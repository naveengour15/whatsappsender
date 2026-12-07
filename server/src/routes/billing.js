const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pool = require('../db');
const { requireAuth, requireTenant, requireAdmin } = require('../lib/auth');
const { invalidateTenantCache, getTenantWithPlan } = require('../lib/tenant');
const { getPlatformSettings, getRazorpayConfig, getTenantRates, creditWallet, calcGst } = require('../lib/wallet');
const { getCompanyProfile, updateCompanyProfile, saveProfileDocument, deleteProfileDocument } = require('../lib/profile');

const router = express.Router();
router.use(requireAuth, requireTenant);

const LOGO_DIR = path.join(__dirname, '..', '..', 'uploads', 'logos');
if (!fs.existsSync(LOGO_DIR)) fs.mkdirSync(LOGO_DIR, { recursive: true });

const uploadLogo = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
const uploadDoc = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

async function extendTenantSubscription(tenantId, planId, periodDays) {
  const days = Math.max(1, Number(periodDays || 30));
  const [[cur]] = await pool.query('SELECT expires_at FROM tenants WHERE id=?', [tenantId]);
  const base = cur?.expires_at && new Date(cur.expires_at).getTime() > Date.now()
    ? new Date(cur.expires_at)
    : new Date();
  const nextExpiry = new Date(base.getTime() + days * 86400 * 1000);
  await pool.query(
    `UPDATE tenants SET plan_id=COALESCE(?, plan_id), status='active', expires_at=? WHERE id=?`,
    [planId || null, nextExpiry, tenantId]
  );
  invalidateTenantCache(tenantId);
  return nextExpiry;
}

// 0. Client Wallet Summary, Rate Card, GST Config, Passbook & GST Invoices
router.get('/wallet', async (req, res, next) => {
  try {
    const [platform, walletInfo] = await Promise.all([
      getPlatformSettings(),
      getTenantRates(req.tenantId),
    ]);
    const txType = req.query.type;
    const txWhere = txType && ['credit', 'debit', 'refund', 'adjust'].includes(txType)
      ? 'WHERE tenant_id=? AND type=?'
      : 'WHERE tenant_id=?';
    const txArgs = txType && ['credit', 'debit', 'refund', 'adjust'].includes(txType)
      ? [req.tenantId, txType]
      : [req.tenantId];

    const [transactions] = await pool.query(
      `SELECT id, type, category, amount, balance_after, ref_type, ref_id, note, created_at
       FROM wallet_transactions ${txWhere}
       ORDER BY id DESC LIMIT 100`,
      txArgs
    );

    const [invoices] = await pool.query(
      `SELECT id, purpose, plan_name, base_amount, gst_percent, gst_amount, total_amount, amount, currency, method, status, period_days, razorpay_payment_id, notes, created_at, paid_at
       FROM payments WHERE tenant_id=? AND status='paid'
       ORDER BY id DESC LIMIT 50`,
      [req.tenantId]
    );

    const [[monthSpend]] = await pool.query(
      `SELECT
        COALESCE(SUM(CASE WHEN type='debit' THEN amount ELSE 0 END), 0) AS debited,
        COALESCE(SUM(CASE WHEN type='refund' THEN amount ELSE 0 END), 0) AS refunded,
        COALESCE(SUM(CASE WHEN type='credit' THEN amount ELSE 0 END), 0) AS credited
       FROM wallet_transactions
       WHERE tenant_id=? AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`,
      [req.tenantId]
    );

    res.json({
      wallet_balance: walletInfo.wallet_balance,
      gstin: walletInfo.gstin,
      rates: walletInfo.rates,
      platform: {
        company_name: platform.company_name,
        company_gstin: platform.company_gstin,
        gst_percent: platform.gst_percent,
      },
      recharge_amounts: platform.recharge_amounts,
      month_stats: {
        spent: Number(Math.max(0, Number(monthSpend.debited || 0) - Number(monthSpend.refunded || 0)).toFixed(2)),
        refunded: Number(monthSpend.refunded || 0),
        recharged: Number(monthSpend.credited || 0),
      },
      razorpay_enabled: !!platform.razorpay?.enabled,
      razorpay_key_id: platform.razorpay?.enabled ? platform.razorpay.key_id : null,
      razorpay_mode: platform.razorpay?.enabled ? platform.razorpay.mode : null,
      transactions: transactions.map((t) => ({ ...t, amount: Number(t.amount), balance_after: Number(t.balance_after) })),
      invoices: invoices.map((i) => ({
        ...i,
        base_amount: Number(i.base_amount || i.amount || 0),
        gst_percent: Number(i.gst_percent || 0),
        gst_amount: Number(i.gst_amount || 0),
        total_amount: Number(i.total_amount || i.amount || 0),
      })),
    });
  } catch (e) { next(e); }
});

// 0b. Create Razorpay Order for Prepaid Wallet Recharge (+ GST)
router.post('/wallet/razorpay/order', requireAdmin, async (req, res, next) => {
  try {
    const rzp = await getRazorpayConfig();
    if (!rzp.enabled) {
      return res.status(400).json({ error: 'Online Razorpay checkout is not configured yet. Please contact support for UPI/Bank recharge.' });
    }
    const platform = await getPlatformSettings();
    const baseInput = Number(req.body?.amount || 0);
    const allowed = platform.recharge_amounts || [];
    if (!Number.isFinite(baseInput) || !allowed.includes(baseInput)) {
      const list = allowed.map((v) => `₹${v.toLocaleString('en-IN')}`).join(', ');
      return res.status(400).json({ error: `Invalid recharge amount. Please choose an allowed pack: ${list}.` });
    }
    const gst = calcGst(baseInput, platform.gst_percent);
    const amountPaise = Math.round(gst.total_amount * 100);

    const auth = Buffer.from(`${rzp.key_id}:${rzp.key_secret}`).toString('base64');
    const r = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: `w${req.tenantId}_${Date.now()}`,
        notes: {
          purpose: 'wallet',
          tenant_id: String(req.tenantId),
          base_amount: String(gst.base_amount),
          gst_amount: String(gst.gst_amount),
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const order = await r.json().catch(() => ({}));
    if (!r.ok || !order.id) {
      return res.status(400).json({ error: order?.error?.description || 'Failed to create Razorpay wallet order.' });
    }

    await pool.query(
      `INSERT INTO payments (tenant_id, purpose, plan_name, base_amount, gst_percent, gst_amount, total_amount, amount, currency, method, status, period_days, razorpay_order_id, notes)
       VALUES (?,?,?,?,?,?,?,?,?,'razorpay','created',0,?,?)`,
      [
        req.tenantId, 'wallet', 'Wallet Recharge',
        gst.base_amount, gst.gst_percent, gst.gst_amount, gst.total_amount, Math.round(gst.total_amount),
        'INR', order.id, `Wallet credit ₹${gst.base_amount} + ${gst.gst_percent}% GST`,
      ]
    );

    res.json({
      order_id: order.id,
      amount: amountPaise,
      currency: 'INR',
      key_id: rzp.key_id,
      tenant_name: req.tenant?.name || 'Workspace',
      ...gst,
    });
  } catch (e) { next(e); }
});

// 0c. Verify Razorpay Wallet Recharge & Credit Exact Base Amount to Wallet
router.post('/wallet/razorpay/verify', requireAdmin, async (req, res, next) => {
  try {
    const rzp = await getRazorpayConfig();
    if (!rzp.enabled) return res.status(400).json({ error: 'Razorpay not configured.' });
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment verification details.' });
    }

    const expected = crypto
      .createHmac('sha256', rzp.key_secret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    const a = Buffer.from(expected);
    const b = Buffer.from(String(razorpay_signature));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      await pool.query(`UPDATE payments SET status='failed' WHERE razorpay_order_id=? AND tenant_id=?`, [razorpay_order_id, req.tenantId]);
      return res.status(400).json({ error: 'Payment signature verification failed.' });
    }

    const [[pay]] = await pool.query(
      `SELECT * FROM payments WHERE razorpay_order_id=? AND tenant_id=? AND purpose='wallet'`,
      [razorpay_order_id, req.tenantId]
    );
    if (!pay) return res.status(404).json({ error: 'Wallet order not found.' });

    let newBalance = null;
    if (pay.status !== 'paid') {
      await pool.query(
        `UPDATE payments SET status='paid', razorpay_payment_id=?, paid_at=NOW() WHERE id=?`,
        [razorpay_payment_id, pay.id]
      );
      const cred = await creditWallet(req.tenantId, {
        amount: Number(pay.base_amount),
        type: 'credit',
        category: 'RECHARGE',
        refType: 'payment',
        refId: String(pay.id),
        note: `Wallet Recharge (#INV-${String(pay.id).padStart(4, '0')} · Razorpay)`,
        io: req.app.get('io'),
      });
      newBalance = cred.balance;
    }

    res.json({ ok: true, wallet_balance: newBalance, credited: Number(pay.base_amount) });
  } catch (e) { next(e); }
});

// 0d. Update Client GSTIN (from Settings Profile)
router.patch('/gstin', requireAdmin, async (req, res, next) => {
  try {
    const gstin = String(req.body?.gstin || '').trim().toUpperCase().slice(0, 30) || null;
    await pool.query('UPDATE tenants SET gstin=? WHERE id=?', [gstin, req.tenantId]);
    invalidateTenantCache(req.tenantId);
    res.json({ ok: true, gstin, tenant: await getTenantWithPlan(req.tenantId) });
  } catch (e) { next(e); }
});

// 0e. Full Client Company Profile & KYC Documents
router.get('/profile', async (req, res, next) => {
  try {
    const profile = await getCompanyProfile(req.tenantId);
    if (!profile) return res.status(404).json({ error: 'Workspace not found.' });
    res.json(profile);
  } catch (e) { next(e); }
});

router.patch('/profile', requireAdmin, async (req, res, next) => {
  try {
    const { profile, tenant } = await updateCompanyProfile(req.tenantId, req.body || {});
    res.json({ ok: true, profile, tenant });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/profile/doc/:kind', requireAdmin, uploadDoc.single('file'), async (req, res, next) => {
  try {
    const r = await saveProfileDocument(req.tenantId, req.params.kind, req.file);
    res.json({ ok: true, ...r });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.delete('/profile/doc/:kind', requireAdmin, async (req, res, next) => {
  try {
    const r = await deleteProfileDocument(req.tenantId, req.params.kind);
    res.json({ ok: true, ...r });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

// 1. Get available plans, Razorpay availability, and client invoice history
router.get('/plans', async (req, res, next) => {
  try {
    const [plans] = await pool.query(
      'SELECT id, name, price_monthly, max_numbers, max_agents, max_contacts, monthly_messages FROM plans WHERE is_active=1 ORDER BY price_monthly ASC, id ASC'
    );
    const [payments] = await pool.query(
      `SELECT id, plan_name, amount, currency, method, status, period_days, razorpay_payment_id, notes, created_at, paid_at
       FROM payments WHERE tenant_id=? AND status='paid' ORDER BY id DESC LIMIT 50`,
      [req.tenantId]
    );
    const rzp = await getRazorpayConfig();
    res.json({
      razorpay_enabled: rzp.enabled,
      razorpay_key_id: rzp.enabled ? rzp.key_id : null,
      plans: plans.map((p) => ({
        ...p,
        price_monthly: Number(p.price_monthly || 0),
        max_numbers: Number(p.max_numbers || 1),
        max_agents: Number(p.max_agents || 2),
        max_contacts: Number(p.max_contacts || 2000),
        monthly_messages: Number(p.monthly_messages || 5000),
      })),
      payments: payments.map((p) => ({ ...p, amount: Number(p.amount || 0) })),
    });
  } catch (e) { next(e); }
});

// 2. Create Razorpay Order for Upgrade / Renewal
router.post('/razorpay/order', requireAdmin, async (req, res, next) => {
  try {
    const rzp = await getRazorpayConfig();
    if (!rzp.enabled) {
      return res.status(400).json({ error: 'Online Razorpay checkout is not configured on this server yet.' });
    }
    const { plan_id, months = 1 } = req.body || {};
    const m = [1, 3, 6, 12].includes(Number(months)) ? Number(months) : 1;
    const [[plan]] = await pool.query('SELECT * FROM plans WHERE id=? AND is_active=1', [plan_id]);
    if (!plan) return res.status(404).json({ error: 'Selected plan not found.' });

    const amountInr = Math.max(1, Number(plan.price_monthly || 0) * m);
    const amountPaise = amountInr * 100;
    const periodDays = m * 30;

    const auth = Buffer.from(`${rzp.key_id}:${rzp.key_secret}`).toString('base64');
    const r = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: `t${req.tenantId}_${Date.now()}`,
        notes: { tenant_id: String(req.tenantId), plan_id: String(plan.id), plan_name: plan.name, months: String(m) },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const order = await r.json().catch(() => ({}));
    if (!r.ok || !order.id) {
      return res.status(400).json({ error: order?.error?.description || 'Failed to create Razorpay order.' });
    }

    await pool.query(
      `INSERT INTO payments (tenant_id, plan_id, plan_name, amount, currency, method, status, period_days, razorpay_order_id, notes)
       VALUES (?,?,?,?,?,'razorpay','created',?,?,?)`,
      [req.tenantId, plan.id, plan.name, amountInr, 'INR', periodDays, order.id, `${m} month(s) subscription`]
    );

    res.json({
      order_id: order.id,
      amount: amountPaise,
      amount_inr: amountInr,
      currency: 'INR',
      key_id: rzp.key_id,
      plan_name: plan.name,
      tenant_name: req.tenant?.name || 'Workspace',
    });
  } catch (e) { next(e); }
});

// 3. Verify Razorpay Payment Signature & Activate/Extend Subscription
router.post('/razorpay/verify', requireAdmin, async (req, res, next) => {
  try {
    const rzp = await getRazorpayConfig();
    if (!rzp.enabled) return res.status(400).json({ error: 'Razorpay not configured.' });
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment verification details.' });
    }

    const expected = crypto
      .createHmac('sha256', rzp.key_secret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    const a = Buffer.from(expected);
    const b = Buffer.from(String(razorpay_signature));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      await pool.query(`UPDATE payments SET status='failed' WHERE razorpay_order_id=? AND tenant_id=?`, [razorpay_order_id, req.tenantId]);
      return res.status(400).json({ error: 'Payment signature verification failed.' });
    }

    const [[pay]] = await pool.query(
      'SELECT * FROM payments WHERE razorpay_order_id=? AND tenant_id=?',
      [razorpay_order_id, req.tenantId]
    );
    if (!pay) return res.status(404).json({ error: 'Order not found.' });

    if (pay.status !== 'paid') {
      await pool.query(
        `UPDATE payments SET status='paid', razorpay_payment_id=?, paid_at=NOW() WHERE id=?`,
        [razorpay_payment_id, pay.id]
      );
      await extendTenantSubscription(req.tenantId, pay.plan_id, pay.period_days);
    }

    const updatedTenant = await getTenantWithPlan(req.tenantId);
    res.json({ ok: true, tenant: updatedTenant });
  } catch (e) { next(e); }
});

// 4. White-Label Workspace Branding (Brand Name & Accent Color)
router.patch('/branding', requireAdmin, async (req, res, next) => {
  try {
    const { brand_name, brand_color, clear_logo } = req.body || {};
    const sets = []; const vals = [];
    if (brand_name !== undefined) {
      sets.push('brand_name=?');
      vals.push(String(brand_name || '').trim().slice(0, 120) || null);
    }
    if (brand_color !== undefined) {
      const hex = String(brand_color || '').trim();
      if (hex && !/^#[0-9a-fA-F]{6}$/.test(hex)) {
        return res.status(400).json({ error: 'Brand color must be a valid hex color (e.g. #6246e5).' });
      }
      sets.push('brand_color=?');
      vals.push(hex || null);
    }
    if (clear_logo) {
      sets.push('logo_url=NULL');
    }
    if (!sets.length) return res.status(400).json({ error: 'No branding changes provided.' });
    await pool.query(`UPDATE tenants SET ${sets.join(', ')} WHERE id=?`, [...vals, req.tenantId]);
    invalidateTenantCache(req.tenantId);
    res.json({ ok: true, tenant: await getTenantWithPlan(req.tenantId) });
  } catch (e) { next(e); }
});

// 5. Upload White-Label Workspace Logo
router.post('/logo', requireAdmin, uploadLogo.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Please select a logo image.' });
    const mime = req.file.mimetype || '';
    const extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' };
    const ext = extMap[mime];
    if (!ext) return res.status(400).json({ error: 'Logo must be PNG, JPG, WEBP, or SVG (max 2 MB).' });

    const filename = `tenant_${req.tenantId}_${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(LOGO_DIR, filename), req.file.buffer);
    const logoUrl = `/uploads/logos/${filename}`;

    await pool.query('UPDATE tenants SET logo_url=? WHERE id=?', [logoUrl, req.tenantId]);
    invalidateTenantCache(req.tenantId);
    res.json({ ok: true, logo_url: logoUrl, tenant: await getTenantWithPlan(req.tenantId) });
  } catch (e) { next(e); }
});

module.exports = router;
module.exports.extendTenantSubscription = extendTenantSubscription;
