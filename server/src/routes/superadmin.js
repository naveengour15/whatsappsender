const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const pool = require('../db');
const { requireAuth, requireSuperAdmin, sign } = require('../lib/auth');
const { invalidateTenantCache } = require('../lib/tenant');
const { getPlatformSettings, updatePlatformSettings, getRazorpayConfig, creditWallet, debitWallet, calcGst } = require('../lib/wallet');
const { getCompanyProfile, updateCompanyProfile, saveProfileDocument, deleteProfileDocument } = require('../lib/profile');
const { syncNumberTemplates, uploadSampleForNumber, createNumberTemplate, deleteNumberTemplate } = require('../lib/templateBuilder');
const { encrypt } = require('../lib/crypto');
const wa = require('../lib/whatsapp');
const sysWa = require('../lib/systemWhatsapp');
const whCfg = require('../lib/webhookConfig');
const { extendTenantSubscription } = require('./billing');

const router = express.Router();
router.use(requireAuth, requireSuperAdmin);
const uploadDoc = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
const uploadTplSample = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } });

function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'workspace';
}

async function uniqueSlug(base) {
  let s = slugify(base);
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? s : `${s}-${Math.floor(100 + Math.random() * 900)}`;
    const [[dup]] = await pool.query('SELECT id FROM tenants WHERE slug=?', [candidate]);
    if (!dup) return candidate;
  }
  return `${s}-${Date.now().toString(36)}`;
}

// 0. Platform Global Settings (GST %, Company Name & GSTIN, Default Category Rates)
router.get('/settings', async (req, res, next) => {
  try {
    res.json(await getPlatformSettings());
  } catch (e) { next(e); }
});

router.patch('/settings', async (req, res, next) => {
  try {
    const updated = await updatePlatformSettings(req.body || {});
    res.json(updated);
  } catch (e) { next(e); }
});

// 0b. Test Razorpay API Credentials (uses submitted keys or saved DB/.env keys)
router.post('/settings/test-razorpay', async (req, res, next) => {
  try {
    const saved = await getRazorpayConfig();
    const keyId = String(req.body?.razorpay_key_id || '').trim() || saved.key_id;
    const keySecret = String(req.body?.razorpay_key_secret || '').trim() || saved.key_secret;
    if (!keyId || !keySecret) {
      return res.status(400).json({ error: 'Please enter both Razorpay Key ID and Key Secret first.' });
    }
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const r = await fetch('https://api.razorpay.com/v1/orders?count=1', {
      method: 'GET',
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(12000),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      return res.status(400).json({ error: data?.error?.description || `Razorpay rejected credentials (HTTP ${r.status}).` });
    }
    const mode = keyId.startsWith('rzp_live_') ? 'LIVE' : keyId.startsWith('rzp_test_') ? 'TEST' : 'CUSTOM';
    res.json({ ok: true, mode, message: `Razorpay connected successfully (${mode} mode)!` });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not reach Razorpay API.' });
  }
});

// 1. Platform Overview KPIs + 7-day trend + top tenants
router.get('/overview', async (req, res, next) => {
  try {
    const [[tStats]] = await pool.query(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(status='active' AND (expires_at IS NULL OR expires_at > NOW())), 0) AS active,
        COALESCE(SUM(status='trial' AND (expires_at IS NULL OR expires_at > NOW())), 0) AS trial,
        COALESCE(SUM(status='suspended'), 0) AS suspended,
        COALESCE(SUM(expires_at IS NOT NULL AND expires_at <= NOW() AND status != 'suspended'), 0) AS expired,
        COALESCE(SUM(expires_at IS NOT NULL AND expires_at > NOW() AND expires_at <= DATE_ADD(NOW(), INTERVAL 7 DAY)), 0) AS expiring_soon
       FROM tenants`
    );

    const [[walletRow]] = await pool.query(
      `SELECT
        (SELECT COALESCE(SUM(wallet_balance), 0) FROM tenants) AS wallet_held,
        (SELECT COALESCE(SUM(total_amount), 0) FROM payments WHERE status='paid' AND paid_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')) AS month_recharges`
    );

    const [[infra]] = await pool.query(
      `SELECT
        (SELECT COUNT(*) FROM wa_numbers) AS numbers,
        (SELECT COUNT(*) FROM contacts) AS contacts,
        (SELECT COUNT(*) FROM users WHERE role != 'super_admin') AS users,
        (SELECT COUNT(*) FROM broadcasts WHERE status IN ('running','scheduled')) AS active_broadcasts`
    );

    const [[msgs]] = await pool.query(
      `SELECT
        COALESCE(SUM(created_at >= CURDATE()), 0) AS today,
        COALESCE(SUM(created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')), 0) AS month,
        COALESCE(SUM(direction='in' AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')), 0) AS month_in,
        COALESCE(SUM(direction='out' AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')), 0) AS month_out
       FROM messages`
    );

    const [trendRows] = await pool.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS day, COUNT(*) AS total
       FROM messages
       WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
       ORDER BY day ASC`
    );
    const trendMap = new Map(trendRows.map((r) => [r.day, Number(r.total || 0)]));
    const trend = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      trend.push({
        day: iso,
        label: d.toLocaleDateString('en-IN', { weekday: 'short' }),
        total: trendMap.get(iso) || 0,
      });
    }

    const [topTenants] = await pool.query(
      `SELECT t.id, t.name, t.status, t.wallet_balance,
        (SELECT COUNT(*) FROM wa_numbers n WHERE n.tenant_id=t.id) AS numbers,
        (SELECT COUNT(*) FROM messages m WHERE m.tenant_id=t.id AND m.created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')) AS month_msgs
       FROM tenants t
       ORDER BY month_msgs DESC, t.id ASC
       LIMIT 6`
    );

    const [[profitRow]] = await pool.query(
      `SELECT
        COALESCE(SUM(CASE WHEN created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN cost_charged ELSE 0 END), 0) AS month_billed,
        COALESCE(SUM(CASE WHEN created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN meta_cost ELSE 0 END), 0) AS month_meta_cost,
        COALESCE(SUM(cost_charged), 0) AS total_billed,
        COALESCE(SUM(meta_cost), 0) AS total_meta_cost
       FROM messages
       WHERE direction='out' AND status != 'failed' AND cost_refunded=0`
    );

    res.json({
      tenants: {
        total: Number(tStats.total || 0),
        active: Number(tStats.active || 0),
        trial: Number(tStats.trial || 0),
        suspended: Number(tStats.suspended || 0),
        expired: Number(tStats.expired || 0),
        expiring_soon: Number(tStats.expiring_soon || 0),
      },
      wallet_held: Number(walletRow.wallet_held || 0),
      month_recharges: Number(walletRow.month_recharges || 0),
      profit: {
        month_billed: Number(profitRow.month_billed || 0),
        month_meta_cost: Number(profitRow.month_meta_cost || 0),
        month_profit: Number((Number(profitRow.month_billed || 0) - Number(profitRow.month_meta_cost || 0)).toFixed(2)),
        total_billed: Number(profitRow.total_billed || 0),
        total_meta_cost: Number(profitRow.total_meta_cost || 0),
        total_profit: Number((Number(profitRow.total_billed || 0) - Number(profitRow.total_meta_cost || 0)).toFixed(2)),
      },
      infra: {
        numbers: Number(infra.numbers || 0),
        contacts: Number(infra.contacts || 0),
        users: Number(infra.users || 0),
        active_broadcasts: Number(infra.active_broadcasts || 0),
      },
      messages: {
        today: Number(msgs.today || 0),
        month: Number(msgs.month || 0),
        month_in: Number(msgs.month_in || 0),
        month_out: Number(msgs.month_out || 0),
      },
      trend,
      top_tenants: topTenants.map((x) => ({ ...x, wallet_balance: Number(x.wallet_balance || 0), numbers: Number(x.numbers), month_msgs: Number(x.month_msgs) })),
    });
  } catch (e) { next(e); }
});

// 2. List all Client Workspaces (Tenants) with real-time usage
router.get('/tenants', async (req, res, next) => {
  try {
    const { q, status } = req.query;
    const where = ['1=1'];
    const vals = [];
    if (q) {
      const like = `%${String(q).trim()}%`;
      where.push('(t.name LIKE ? OR t.slug LIKE ? OR EXISTS (SELECT 1 FROM users u WHERE u.tenant_id=t.id AND (u.email LIKE ? OR u.name LIKE ?)))');
      vals.push(like, like, like, like);
    }
    if (status === 'expired') {
      where.push(`t.expires_at IS NOT NULL AND t.expires_at <= NOW() AND t.status != 'suspended'`);
    } else if (status) {
      where.push('t.status=?');
      vals.push(status);
    }

    const sys = await getPlatformSettings();
    const [rows] = await pool.query(
      `SELECT t.*,
        COALESCE(t.max_numbers, 5) AS eff_max_numbers,
        COALESCE(t.max_agents, 10) AS eff_max_agents,
        COALESCE(t.max_contacts, 50000) AS eff_max_contacts,
        COALESCE(t.rate_marketing, ?) AS eff_rate_marketing,
        COALESCE(t.rate_marketing_image, ?) AS eff_rate_marketing_image,
        COALESCE(t.rate_marketing_video, ?) AS eff_rate_marketing_video,
        COALESCE(t.rate_marketing_document, ?) AS eff_rate_marketing_document,
        COALESCE(t.rate_utility, ?) AS eff_rate_utility,
        COALESCE(t.rate_authentication, ?) AS eff_rate_authentication,
        COALESCE(t.rate_service, ?) AS eff_rate_service,
        (SELECT u.name FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id ASC LIMIT 1) AS owner_name,
        (SELECT u.email FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id ASC LIMIT 1) AS owner_email,
        (SELECT COUNT(*) FROM wa_numbers n WHERE n.tenant_id=t.id) AS numbers_used,
        (SELECT COUNT(*) FROM users u WHERE u.tenant_id=t.id AND u.role!='super_admin') AS agents_used,
        (SELECT COUNT(*) FROM contacts c WHERE c.tenant_id=t.id) AS contacts_used,
        (SELECT COUNT(*) FROM messages m WHERE m.tenant_id=t.id AND m.direction='out' AND m.created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')) AS messages_month,
        (SELECT COALESCE(SUM(m.cost_charged - m.meta_cost), 0) FROM messages m WHERE m.tenant_id=t.id AND m.direction='out' AND m.status!='failed' AND m.cost_refunded=0 AND m.created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')) AS month_profit
       FROM tenants t
       WHERE ${where.join(' AND ')}
       ORDER BY t.id DESC`,
      [
        sys.rates.MARKETING_TEXT,
        sys.rates.MARKETING_IMAGE,
        sys.rates.MARKETING_VIDEO,
        sys.rates.MARKETING_DOCUMENT,
        sys.rates.UTILITY,
        sys.rates.AUTHENTICATION,
        sys.rates.SERVICE,
        ...vals,
      ]
    );

    res.json(rows.map((r) => ({
      ...r,
      wallet_balance: Number(r.wallet_balance || 0),
      price_monthly: Number(r.price_monthly || 0),
      eff_max_numbers: Number(r.eff_max_numbers),
      eff_max_agents: Number(r.eff_max_agents),
      eff_max_contacts: Number(r.eff_max_contacts),
      eff_monthly_messages: Number(r.eff_monthly_messages || 0),
      eff_rate_marketing: Number(r.eff_rate_marketing),
      eff_rate_marketing_image: Number(r.eff_rate_marketing_image),
      eff_rate_marketing_video: Number(r.eff_rate_marketing_video),
      eff_rate_marketing_document: Number(r.eff_rate_marketing_document),
      eff_rate_utility: Number(r.eff_rate_utility),
      eff_rate_authentication: Number(r.eff_rate_authentication),
      eff_rate_service: Number(r.eff_rate_service),
      has_custom_rates: [
        r.rate_marketing, r.rate_marketing_image, r.rate_marketing_video, r.rate_marketing_document,
        r.rate_utility, r.rate_authentication, r.rate_service,
      ].some((x) => x !== null && x !== undefined),
      month_profit: Number(Number(r.month_profit || 0).toFixed(2)),
      numbers_used: Number(r.numbers_used || 0),
      agents_used: Number(r.agents_used || 0),
      contacts_used: Number(r.contacts_used || 0),
      messages_month: Number(r.messages_month || 0),
      is_expired: !!(r.expires_at && new Date(r.expires_at).getTime() < Date.now()),
    })));
  } catch (e) { next(e); }
});

// 3. Onboard a New Client Workspace + Initial Admin Account
router.post('/tenants', async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    const {
      company_name, owner_name, owner_email, owner_password,
      plan_id, status = 'active', expires_at, notes,
      max_numbers, max_agents, max_contacts, monthly_messages,
    } = req.body || {};

    if (!company_name || !owner_name || !owner_email || !owner_password || String(owner_password).length < 6) {
      return res.status(400).json({ error: 'Company name, owner name, email, and 6+ char password are required.' });
    }

    const cleanEmail = String(owner_email).toLowerCase().trim();
    const [[dup]] = await conn.query('SELECT id FROM users WHERE email=?', [cleanEmail]);
    if (dup) return res.status(409).json({ error: 'This owner email is already registered.' });

    const slug = await uniqueSlug(company_name);
    const cleanStatus = ['active', 'trial', 'inactive', 'suspended'].includes(status) ? status : 'active';
    const expDate = expires_at ? new Date(expires_at) : null;
    const optNum = (v) => (v === '' || v === null || v === undefined ? null : Math.max(1, Number(v)));

    await conn.beginTransaction();
    const [tr] = await conn.query(
      `INSERT INTO tenants (name, slug, plan_id, status, expires_at, max_numbers, max_agents, max_contacts, monthly_messages, notes)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        String(company_name).trim(), slug, plan_id ? Number(plan_id) : null, cleanStatus, expDate,
        optNum(max_numbers), optNum(max_agents), optNum(max_contacts), optNum(monthly_messages),
        notes ? String(notes).trim() : null,
      ]
    );
    const tenantId = tr.insertId;
    const hash = await bcrypt.hash(String(owner_password), 10);
    await conn.query(
      `INSERT INTO users (tenant_id, name, email, password_hash, role) VALUES (?,?,?,?,?)`,
      [tenantId, String(owner_name).trim(), cleanEmail, hash, 'admin']
    );
    await conn.commit();

    res.json({ id: tenantId, slug, owner_email: cleanEmail });
  } catch (e) {
    try { await conn.rollback(); } catch { /* ignore */ }
    next(e);
  } finally {
    conn.release();
  }
});

// 4. Update Client Plan / Status / Expiry / Quota Overrides
router.patch('/tenants/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const {
      name, plan_id, status, expires_at, notes, gstin,
      max_numbers, max_agents, max_contacts, monthly_messages,
      rate_marketing, rate_marketing_image, rate_marketing_video, rate_marketing_document,
      rate_utility, rate_authentication, rate_service,
      brand_name, brand_color,
    } = req.body || {};

    const sets = []; const vals = [];
    const optNum = (v) => (v === '' || v === null || v === undefined ? null : Math.max(1, Number(v)));
    const optRate = (v) => (v === '' || v === null || v === undefined ? null : Math.max(0, Number(v)));

    if (name !== undefined && String(name).trim()) {
      const cleanName = String(name).trim();
      sets.push('name=?'); vals.push(cleanName);
      if (brand_name === undefined) { sets.push('brand_name=?'); vals.push(cleanName); }
    }
    if (plan_id !== undefined) { sets.push('plan_id=?'); vals.push(plan_id ? Number(plan_id) : null); }
    if (status && ['active', 'trial', 'inactive', 'suspended'].includes(status)) { sets.push('status=?'); vals.push(status); }
    if (expires_at !== undefined) { sets.push('expires_at=?'); vals.push(expires_at ? new Date(expires_at) : null); }
    if (notes !== undefined) { sets.push('notes=?'); vals.push(notes ? String(notes).trim() : null); }
    if (gstin !== undefined) { sets.push('gstin=?'); vals.push(gstin ? String(gstin).trim().toUpperCase().slice(0, 30) : null); }
    if (max_numbers !== undefined) { sets.push('max_numbers=?'); vals.push(optNum(max_numbers)); }
    if (max_agents !== undefined) { sets.push('max_agents=?'); vals.push(optNum(max_agents)); }
    if (max_contacts !== undefined) { sets.push('max_contacts=?'); vals.push(optNum(max_contacts)); }
    if (monthly_messages !== undefined) { sets.push('monthly_messages=?'); vals.push(optNum(monthly_messages)); }
    if (rate_marketing !== undefined) { sets.push('rate_marketing=?'); vals.push(optRate(rate_marketing)); }
    if (rate_marketing_image !== undefined) { sets.push('rate_marketing_image=?'); vals.push(optRate(rate_marketing_image)); }
    if (rate_marketing_video !== undefined) { sets.push('rate_marketing_video=?'); vals.push(optRate(rate_marketing_video)); }
    if (rate_marketing_document !== undefined) { sets.push('rate_marketing_document=?'); vals.push(optRate(rate_marketing_document)); }
    if (rate_utility !== undefined) { sets.push('rate_utility=?'); vals.push(optRate(rate_utility)); }
    if (rate_authentication !== undefined) { sets.push('rate_authentication=?'); vals.push(optRate(rate_authentication)); }
    if (rate_service !== undefined) { sets.push('rate_service=?'); vals.push(optRate(rate_service)); }
    if (brand_name !== undefined) { sets.push('brand_name=?'); vals.push(String(brand_name || '').trim().slice(0, 120) || null); }
    if (brand_color !== undefined) { sets.push('brand_color=?'); vals.push(String(brand_color || '').trim() || null); }

    if (!sets.length) return res.status(400).json({ error: 'No changes provided.' });
    const [r] = await pool.query(`UPDATE tenants SET ${sets.join(', ')} WHERE id=?`, [...vals, id]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Workspace not found.' });

    // Pause any running broadcasts immediately if suspended
    if (status === 'suspended') {
      await pool.query(`UPDATE broadcasts SET status='paused', next_batch_at=NULL WHERE tenant_id=? AND status='running'`, [id]);
    }
    invalidateTenantCache(id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// 5. Reset Client User Password (defaults to primary admin if user_id omitted)
router.post('/tenants/:id/reset-password', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { password, user_id } = req.body || {};
    if (!password || String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    const [[target]] = user_id
      ? await pool.query(`SELECT id, name, email, role FROM users WHERE id=? AND tenant_id=? AND role != 'super_admin'`, [Number(user_id), id])
      : await pool.query(`SELECT id, name, email, role FROM users WHERE tenant_id=? AND role='admin' ORDER BY id ASC LIMIT 1`, [id]);
    if (!target) return res.status(404).json({ error: 'No matching user found in this workspace.' });
    await pool.query('UPDATE users SET password_hash=? WHERE id=?', [await bcrypt.hash(String(password), 10), target.id]);
    res.json({ ok: true, email: target.email, name: target.name });
  } catch (e) { next(e); }
});

// 5b. List Client Users (Admins & Agents)
router.get('/tenants/:id/users', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, email, role, created_at FROM users WHERE tenant_id=? AND role != 'super_admin' ORDER BY role='admin' DESC, id ASC`,
      [Number(req.params.id)]
    );
    res.json(rows);
  } catch (e) { next(e); }
});

// 6. 1-Click Impersonate ("Open Client Panel" for Support)
router.post('/tenants/:id/impersonate', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[tenant]] = await pool.query('SELECT id, name FROM tenants WHERE id=?', [id]);
    if (!tenant) return res.status(404).json({ error: 'Workspace not found.' });
    const [[admin]] = await pool.query(
      `SELECT id, tenant_id, name, email, role FROM users WHERE tenant_id=? AND role='admin' ORDER BY id ASC LIMIT 1`,
      [id]
    );
    const targetUser = admin || { id: req.user.id, tenant_id: id, name: `${req.user.name} (Support)`, role: 'admin' };
    const token = sign(
      { id: targetUser.id, role: 'admin', name: targetUser.name, tenant_id: id },
      { impersonated_by: req.user.id }
    );
    res.json({ token, tenant_name: tenant.name });
  } catch (e) { next(e); }
});

// 6b. Super Admin: Manual Wallet Recharge (+ GST Invoice) or Direct Balance Adjustment
router.post('/tenants/:id/wallet', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { mode = 'recharge', amount, apply_gst = true, notes = '' } = req.body || {};
    const amt = Number(amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ error: 'Enter a valid amount greater than 0.' });

    const [[t]] = await pool.query('SELECT id, name FROM tenants WHERE id=?', [id]);
    if (!t) return res.status(404).json({ error: 'Workspace not found.' });

    const io = req.app.get('io');
    if (mode === 'adjust_deduct') {
      const deb = await debitWallet(id, {
        amount: amt,
        category: 'MANUAL',
        refType: 'manual',
        note: notes ? `Admin deduct: ${notes}` : 'Manual admin deduction',
        io,
      });
      if (!deb.ok) return res.status(400).json({ error: deb.error });
      return res.json({ ok: true, wallet_balance: deb.balance });
    }

    if (mode === 'adjust_add') {
      const cred = await creditWallet(id, {
        amount: amt,
        type: 'adjust',
        category: 'MANUAL',
        refType: 'manual',
        note: notes ? `Admin credit: ${notes}` : 'Manual wallet bonus / adjustment',
        io,
      });
      return res.json({ ok: true, wallet_balance: cred.balance });
    }

    // Default mode === 'recharge': creates GST Invoice + credits exact base amount to wallet
    const platform = await getPlatformSettings();
    const gst = calcGst(amt, apply_gst ? platform.gst_percent : 0);
    const [ins] = await pool.query(
      `INSERT INTO payments (tenant_id, purpose, plan_name, base_amount, gst_percent, gst_amount, total_amount, amount, currency, method, status, period_days, notes, paid_at)
       VALUES (?,?,?,?,?,?,?,?,?,'manual','paid',0,?,NOW())`,
      [
        id, 'wallet', 'Wallet Recharge',
        gst.base_amount, gst.gst_percent, gst.gst_amount, gst.total_amount, Math.round(gst.total_amount),
        'INR', notes ? String(notes).trim().slice(0, 250) : `Wallet recharge ₹${gst.base_amount} + ${gst.gst_percent}% GST`,
      ]
    );
    const cred = await creditWallet(id, {
      amount: gst.base_amount,
      type: 'credit',
      category: 'RECHARGE',
      refType: 'payment',
      refId: String(ins.insertId),
      note: `Wallet Recharge (#INV-${String(ins.insertId).padStart(4, '0')}${notes ? ` · ${notes}` : ''})`,
      io,
    });
    res.json({ ok: true, payment_id: ins.insertId, wallet_balance: cred.balance, ...gst });
  } catch (e) { next(e); }
});

// 6c. View any client's Wallet Passbook
router.get('/tenants/:id/wallet-transactions', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, type, category, amount, balance_after, ref_type, ref_id, note, created_at
       FROM wallet_transactions WHERE tenant_id=? ORDER BY id DESC LIMIT 100`,
      [req.params.id]
    );
    res.json(rows.map((r) => ({ ...r, amount: Number(r.amount), balance_after: Number(r.balance_after) })));
  } catch (e) { next(e); }
});

// 6d. Super Admin: View / Edit / Upload any Client's Company Profile & KYC Docs
router.get('/tenants/:id/profile', async (req, res, next) => {
  try {
    const profile = await getCompanyProfile(Number(req.params.id));
    if (!profile) return res.status(404).json({ error: 'Workspace not found.' });
    res.json(profile);
  } catch (e) { next(e); }
});

router.patch('/tenants/:id/profile', async (req, res, next) => {
  try {
    const { profile } = await updateCompanyProfile(Number(req.params.id), req.body || {});
    res.json({ ok: true, profile });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.post('/tenants/:id/profile/doc/:kind', uploadDoc.single('file'), async (req, res, next) => {
  try {
    const { url, profile } = await saveProfileDocument(Number(req.params.id), req.params.kind, req.file);
    res.json({ ok: true, url, profile });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

router.delete('/tenants/:id/profile/doc/:kind', async (req, res, next) => {
  try {
    const { profile } = await deleteProfileDocument(Number(req.params.id), req.params.kind);
    res.json({ ok: true, profile });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

// 6e. Super Admin: Manage Multiple WhatsApp Numbers for any Client
router.get('/tenants/:id/numbers', async (req, res, next) => {
  try {
    const tenantId = Number(req.params.id);
    const [rows] = await pool.query(
      `SELECT n.id, n.tenant_id, n.label, n.display_phone, n.verified_name, n.phone_number_id, n.waba_id,
        n.is_active, n.subscribed, n.created_at,
        (SELECT COUNT(*) FROM templates t WHERE t.number_id=n.id AND t.status='APPROVED') AS approved_templates,
        (SELECT COUNT(*) FROM contacts c WHERE c.number_id=n.id) AS contacts_count
       FROM wa_numbers n WHERE n.tenant_id=? ORDER BY n.id ASC`,
      [tenantId]
    );
    const wh = await whCfg.getTenantWebhookConfig(tenantId, false);
    res.json({
      verify_token: wh.verify_token,
      webhook: wh,
      numbers: rows.map((r) => ({
        ...r,
        approved_templates: Number(r.approved_templates || 0),
        contacts_count: Number(r.contacts_count || 0),
      })),
    });
  } catch (e) { next(e); }
});

router.post('/tenants/:id/numbers', async (req, res, next) => {
  try {
    const tenantId = Number(req.params.id);
    const { label, phone_number_id, waba_id, access_token, pin } = req.body || {};
    if (!label || !phone_number_id || !waba_id || !access_token) {
      return res.status(400).json({ error: 'Label, Phone Number ID, WABA ID, and Permanent Access Token are required.' });
    }
    const pnid = String(phone_number_id).trim();
    const waba = String(waba_id).trim();
    const token = String(access_token).trim();

    const [[dup]] = await pool.query('SELECT id, tenant_id FROM wa_numbers WHERE phone_number_id=?', [pnid]);
    if (dup) return res.status(409).json({ error: 'This Phone Number ID is already connected to a workspace.' });

    let info = {};
    try { info = await wa.getNumberInfo(token, pnid); }
    catch (e) { return res.status(400).json({ error: `Meta could not verify this number/token: ${e.message}` }); }

    const warnings = [];
    let subscribed = 0;
    try { await wa.subscribeWaba(token, waba); subscribed = 1; }
    catch (e) { warnings.push(`Webhook subscription warning: ${e.message}`); }
    if (pin) {
      try { await wa.registerNumber(token, pnid, String(pin)); }
      catch (e) { warnings.push(`Number registration warning: ${e.message}`); }
    }

    const [r] = await pool.query(
      `INSERT INTO wa_numbers (tenant_id, label, display_phone, verified_name, phone_number_id, waba_id, access_token_enc, subscribed)
       VALUES (?,?,?,?,?,?,?,?)`,
      [tenantId, String(label).trim(), info.display_phone_number || null, info.verified_name || null, pnid, waba, encrypt(token), subscribed]
    );
    const [[row]] = await pool.query(
      `SELECT id, tenant_id, label, display_phone, verified_name, phone_number_id, waba_id, is_active, subscribed, created_at
       FROM wa_numbers WHERE id=?`,
      [r.insertId]
    );
    res.json({ ok: true, number: row, warnings });
  } catch (e) { next(e); }
});

router.patch('/tenants/:id/numbers/:numId', async (req, res, next) => {
  try {
    const tenantId = Number(req.params.id);
    const numId = Number(req.params.numId);
    const { label, phone_number_id, waba_id, access_token, is_active } = req.body || {};
    const sets = []; const vals = [];
    if (label !== undefined && String(label).trim()) { sets.push('label=?'); vals.push(String(label).trim()); }
    if (phone_number_id !== undefined && String(phone_number_id).trim()) { sets.push('phone_number_id=?'); vals.push(String(phone_number_id).trim()); }
    if (waba_id !== undefined && String(waba_id).trim()) { sets.push('waba_id=?'); vals.push(String(waba_id).trim()); }
    if (access_token !== undefined && String(access_token).trim()) { sets.push('access_token_enc=?'); vals.push(encrypt(String(access_token).trim())); }
    if (typeof is_active === 'boolean') { sets.push('is_active=?'); vals.push(is_active ? 1 : 0); }
    if (!sets.length) return res.status(400).json({ error: 'No changes provided.' });
    const [r] = await pool.query(`UPDATE wa_numbers SET ${sets.join(', ')} WHERE id=? AND tenant_id=?`, [...vals, numId, tenantId]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Number not found for this client.' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/tenants/:id/numbers/:numId/resubscribe', async (req, res, next) => {
  try {
    const tenantId = Number(req.params.id);
    const n = await wa.getNumber(Number(req.params.numId));
    if (!n || Number(n.tenant_id) !== tenantId) return res.status(404).json({ error: 'Number not found.' });
    try {
      await wa.subscribeWaba(n.token, n.waba_id);
      await pool.query('UPDATE wa_numbers SET subscribed=1 WHERE id=? AND tenant_id=?', [n.id, tenantId]);
      res.json({ ok: true });
    } catch (e) {
      await pool.query('UPDATE wa_numbers SET subscribed=0 WHERE id=? AND tenant_id=?', [n.id, tenantId]);
      res.status(400).json({ error: e.message });
    }
  } catch (e) { next(e); }
});

router.delete('/tenants/:id/numbers/:numId', async (req, res, next) => {
  try {
    await pool.query('DELETE FROM wa_numbers WHERE id=? AND tenant_id=?', [Number(req.params.numId), Number(req.params.id)]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// 6e-2. Super Admin: Manage Templates for any Client & Number
router.get('/tenants/:id/templates', async (req, res, next) => {
  try {
    const tenantId = Number(req.params.id);
    const numberId = Number(req.query.number_id || 0);
    if (!numberId) return res.json([]);
    const [rows] = await pool.query(
      'SELECT * FROM templates WHERE tenant_id=? AND number_id=? ORDER BY id DESC, name, language',
      [tenantId, numberId]
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/tenants/:id/templates/sync', async (req, res, next) => {
  try {
    const r = await syncNumberTemplates(Number(req.params.id), Number(req.body?.number_id));
    res.json(r);
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

router.post('/tenants/:id/templates/upload-sample', uploadTplSample.single('file'), async (req, res, next) => {
  try {
    const r = await uploadSampleForNumber(Number(req.params.id), Number(req.body?.number_id), req.body?.header_format, req.file);
    res.json({ ok: true, ...r });
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

router.post('/tenants/:id/templates', async (req, res, next) => {
  try {
    const r = await createNumberTemplate(Number(req.params.id), Number(req.body?.number_id), req.body || {});
    res.json(r);
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

router.delete('/tenants/:id/templates/:tplId', async (req, res, next) => {
  try {
    const r = await deleteNumberTemplate(Number(req.params.id), Number(req.params.tplId));
    res.json(r);
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

// 6f. Super Admin: Full Wallet Summary, Recharge Invoices & Passbook for a Client
router.get('/tenants/:id/wallet-summary', async (req, res, next) => {
  try {
    const tenantId = Number(req.params.id);
    const [[t]] = await pool.query('SELECT id, name, wallet_balance FROM tenants WHERE id=?', [tenantId]);
    if (!t) return res.status(404).json({ error: 'Workspace not found.' });

    const [[mStats]] = await pool.query(
      `SELECT
        COALESCE(SUM(CASE WHEN type='debit' THEN amount ELSE 0 END), 0) AS debited,
        COALESCE(SUM(CASE WHEN type='refund' THEN amount ELSE 0 END), 0) AS refunded,
        COALESCE(SUM(CASE WHEN type='credit' THEN amount ELSE 0 END), 0) AS credited
       FROM wallet_transactions
       WHERE tenant_id=? AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`,
      [tenantId]
    );
    const [invoices] = await pool.query(
      `SELECT id, purpose, plan_name, base_amount, gst_percent, gst_amount, total_amount, amount, method, status, razorpay_payment_id, notes, created_at, paid_at
       FROM payments WHERE tenant_id=? AND status='paid' ORDER BY id DESC LIMIT 80`,
      [tenantId]
    );
    const txType = req.query.type;
    const txWhere = txType && ['credit', 'debit', 'refund', 'adjust'].includes(txType)
      ? 'WHERE tenant_id=? AND type=?'
      : 'WHERE tenant_id=?';
    const txArgs = txType && ['credit', 'debit', 'refund', 'adjust'].includes(txType)
      ? [tenantId, txType]
      : [tenantId];
    const [transactions] = await pool.query(
      `SELECT id, type, category, amount, balance_after, ref_type, ref_id, note, created_at
       FROM wallet_transactions ${txWhere} ORDER BY id DESC LIMIT 120`,
      txArgs
    );

    res.json({
      wallet_balance: Number(t.wallet_balance || 0),
      month_stats: {
        spent: Number(Math.max(0, Number(mStats.debited || 0) - Number(mStats.refunded || 0)).toFixed(2)),
        refunded: Number(mStats.refunded || 0),
        recharged: Number(mStats.credited || 0),
      },
      invoices: invoices.map((i) => ({
        ...i,
        base_amount: Number(i.base_amount || i.amount || 0),
        gst_percent: Number(i.gst_percent || 0),
        gst_amount: Number(i.gst_amount || 0),
        total_amount: Number(i.total_amount || i.amount || 0),
      })),
      transactions: transactions.map((tx) => ({
        ...tx,
        amount: Number(tx.amount || 0),
        balance_after: Number(tx.balance_after || 0),
      })),
    });
  } catch (e) { next(e); }
});

// 6g. Super Admin: Client Broadcast Campaigns & Outbound Message History
router.get('/tenants/:id/campaigns', async (req, res, next) => {
  try {
    const tenantId = Number(req.params.id);
    const [broadcasts] = await pool.query(
      `SELECT b.id, b.name, b.template_name, b.language, b.category, b.unit_cost, b.unit_meta_cost, b.status,
        b.source_type, b.source_filename, b.created_at, b.finished_at,
        n.label AS number_label,
        COUNT(r.id) AS total,
        COALESCE(SUM(r.status IN ('sent','delivered','read')), 0) AS sent,
        COALESCE(SUM(r.status IN ('delivered','read')), 0) AS delivered,
        COALESCE(SUM(r.status='read'), 0) AS read_count,
        COALESCE(SUM(r.status='failed'), 0) AS failed,
        COALESCE(SUM(r.status='pending'), 0) AS pending
       FROM broadcasts b
       LEFT JOIN wa_numbers n ON n.id = b.number_id
       LEFT JOIN broadcast_recipients r ON r.broadcast_id = b.id
       WHERE b.tenant_id=?
       GROUP BY b.id
       ORDER BY b.id DESC LIMIT 60`,
      [tenantId]
    );

    const [messages] = await pool.query(
      `SELECT m.id, m.type, m.body, m.category, m.cost_charged, m.meta_cost, m.cost_refunded, m.status, m.error_text, m.created_at,
        c.wa_id AS phone, c.name AS contact_name, n.label AS number_label
       FROM messages m
       JOIN conversations cv ON cv.id = m.conversation_id
       JOIN contacts c ON c.id = cv.contact_id
       LEFT JOIN wa_numbers n ON n.id = m.number_id
       WHERE m.tenant_id=? AND m.direction='out'
       ORDER BY m.id DESC LIMIT 100`,
      [tenantId]
    );

    res.json({
      broadcasts: broadcasts.map((b) => ({
        ...b,
        unit_cost: Number(b.unit_cost || 0),
        unit_meta_cost: Number(b.unit_meta_cost || 0),
        total: Number(b.total || 0),
        sent: Number(b.sent || 0),
        delivered: Number(b.delivered || 0),
        read_count: Number(b.read_count || 0),
        failed: Number(b.failed || 0),
        pending: Number(b.pending || 0),
      })),
      messages: messages.map((m) => ({
        ...m,
        cost_charged: Number(m.cost_charged || 0),
        meta_cost: Number(m.meta_cost || 0),
        profit: m.status !== 'failed' && !m.cost_refunded ? Number((Number(m.cost_charged || 0) - Number(m.meta_cost || 0)).toFixed(2)) : 0,
      })),
    });
  } catch (e) { next(e); }
});

// 7. Delete a Client Workspace (Default Workspace #1 is protected)
router.delete('/tenants/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (id === 1) return res.status(400).json({ error: 'Default Workspace (#1) cannot be deleted.' });
    await pool.query('DELETE FROM wa_numbers WHERE tenant_id=?', [id]);
    await pool.query('DELETE FROM tags WHERE tenant_id=?', [id]);
    await pool.query('DELETE FROM quick_replies WHERE tenant_id=?', [id]);
    await pool.query('DELETE FROM webhook_logs WHERE tenant_id=?', [id]);
    await pool.query('DELETE FROM users WHERE tenant_id=? AND role != \'super_admin\'', [id]);
    await pool.query('DELETE FROM wallet_transactions WHERE tenant_id=?', [id]);
    await pool.query('DELETE FROM tenants WHERE id=?', [id]);
    invalidateTenantCache(id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// 8. Subscription Plans CRUD
router.get('/plans', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.*, (SELECT COUNT(*) FROM tenants t WHERE t.plan_id=p.id) AS tenant_count
       FROM plans p ORDER BY p.price_monthly ASC, p.id ASC`
    );
    res.json(rows.map((p) => ({
      ...p,
      price_monthly: Number(p.price_monthly || 0),
      max_numbers: Number(p.max_numbers || 1),
      max_agents: Number(p.max_agents || 2),
      max_contacts: Number(p.max_contacts || 2000),
      monthly_messages: Number(p.monthly_messages || 5000),
      rate_marketing: Number(p.rate_marketing ?? 0.95),
      rate_utility: Number(p.rate_utility ?? 0.20),
      rate_authentication: Number(p.rate_authentication ?? 0.20),
      rate_service: Number(p.rate_service ?? 0.00),
      tenant_count: Number(p.tenant_count || 0),
    })));
  } catch (e) { next(e); }
});

router.post('/plans', async (req, res, next) => {
  try {
    const {
      name, price_monthly = 0, max_numbers = 1, max_agents = 2, max_contacts = 2000, monthly_messages = 5000,
      rate_marketing = 0.95, rate_utility = 0.20, rate_authentication = 0.20, rate_service = 0.00,
    } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Plan name is required.' });
    const [r] = await pool.query(
      `INSERT INTO plans (name, price_monthly, max_numbers, max_agents, max_contacts, monthly_messages, rate_marketing, rate_utility, rate_authentication, rate_service)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        String(name).trim(), Math.max(0, Number(price_monthly) || 0), Math.max(1, Number(max_numbers) || 1),
        Math.max(1, Number(max_agents) || 1), Math.max(100, Number(max_contacts) || 1000), Math.max(100, Number(monthly_messages) || 1000),
        Math.max(0, Number(rate_marketing) || 0), Math.max(0, Number(rate_utility) || 0),
        Math.max(0, Number(rate_authentication) || 0), Math.max(0, Number(rate_service) || 0),
      ]
    );
    res.json({ id: r.insertId });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A plan with this name already exists.' });
    next(e);
  }
});

router.patch('/plans/:id', async (req, res, next) => {
  try {
    const {
      name, price_monthly, max_numbers, max_agents, max_contacts, monthly_messages, is_active,
      rate_marketing, rate_utility, rate_authentication, rate_service,
    } = req.body || {};
    const sets = []; const vals = [];
    if (name !== undefined && String(name).trim()) { sets.push('name=?'); vals.push(String(name).trim()); }
    if (price_monthly !== undefined) { sets.push('price_monthly=?'); vals.push(Math.max(0, Number(price_monthly) || 0)); }
    if (max_numbers !== undefined) { sets.push('max_numbers=?'); vals.push(Math.max(1, Number(max_numbers) || 1)); }
    if (max_agents !== undefined) { sets.push('max_agents=?'); vals.push(Math.max(1, Number(max_agents) || 1)); }
    if (max_contacts !== undefined) { sets.push('max_contacts=?'); vals.push(Math.max(100, Number(max_contacts) || 1000)); }
    if (monthly_messages !== undefined) { sets.push('monthly_messages=?'); vals.push(Math.max(100, Number(monthly_messages) || 1000)); }
    if (rate_marketing !== undefined) { sets.push('rate_marketing=?'); vals.push(Math.max(0, Number(rate_marketing) || 0)); }
    if (rate_utility !== undefined) { sets.push('rate_utility=?'); vals.push(Math.max(0, Number(rate_utility) || 0)); }
    if (rate_authentication !== undefined) { sets.push('rate_authentication=?'); vals.push(Math.max(0, Number(rate_authentication) || 0)); }
    if (rate_service !== undefined) { sets.push('rate_service=?'); vals.push(Math.max(0, Number(rate_service) || 0)); }
    if (typeof is_active === 'boolean') { sets.push('is_active=?'); vals.push(is_active ? 1 : 0); }
    if (!sets.length) return res.status(400).json({ error: 'No changes provided.' });
    await pool.query(`UPDATE plans SET ${sets.join(', ')} WHERE id=?`, [...vals, req.params.id]);
    invalidateTenantCache(); // Refresh cached plan limits for all tenants
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A plan with this name already exists.' });
    next(e);
  }
});

router.delete('/plans/:id', async (req, res, next) => {
  try {
    const [[{ c }]] = await pool.query('SELECT COUNT(*) AS c FROM tenants WHERE plan_id=?', [req.params.id]);
    if (Number(c) > 0) return res.status(400).json({ error: `${c} workspace(s) are currently using this plan. Reassign them first.` });
    await pool.query('DELETE FROM plans WHERE id=?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// 9. Platform Payments Ledger + Manual Payment Recording (UPI / Bank / Cash)
router.get('/payments', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.*, t.name AS tenant_name
       FROM payments p
       LEFT JOIN tenants t ON t.id = p.tenant_id
       WHERE p.status='paid'
       ORDER BY p.id DESC LIMIT 200`
    );
    const [[totals]] = await pool.query(
      `SELECT
        COALESCE(SUM(CASE WHEN total_amount > 0 THEN total_amount ELSE amount END), 0) AS total_revenue,
        COALESCE(SUM(base_amount), 0) AS total_base,
        COALESCE(SUM(gst_amount), 0) AS total_gst,
        COALESCE(SUM(CASE WHEN paid_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN (CASE WHEN total_amount > 0 THEN total_amount ELSE amount END) ELSE 0 END), 0) AS month_revenue,
        COUNT(*) AS count
       FROM payments WHERE status='paid'`
    );
    const [[held]] = await pool.query('SELECT COALESCE(SUM(wallet_balance), 0) AS wallet_held FROM tenants');
    const [[profitRow]] = await pool.query(
      `SELECT
        COALESCE(SUM(CASE WHEN created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN cost_charged ELSE 0 END), 0) AS month_billed,
        COALESCE(SUM(CASE WHEN created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN meta_cost ELSE 0 END), 0) AS month_meta_cost,
        COALESCE(SUM(cost_charged), 0) AS total_billed,
        COALESCE(SUM(meta_cost), 0) AS total_meta_cost
       FROM messages
       WHERE direction='out' AND status != 'failed' AND cost_refunded=0`
    );
    res.json({
      totals: {
        total_revenue: Number(totals.total_revenue || 0),
        total_base: Number(totals.total_base || 0),
        total_gst: Number(totals.total_gst || 0),
        month_revenue: Number(totals.month_revenue || 0),
        wallet_held: Number(held.wallet_held || 0),
        count: Number(totals.count || 0),
        month_billed: Number(profitRow.month_billed || 0),
        month_meta_cost: Number(profitRow.month_meta_cost || 0),
        month_profit: Number((Number(profitRow.month_billed || 0) - Number(profitRow.month_meta_cost || 0)).toFixed(2)),
        total_billed: Number(profitRow.total_billed || 0),
        total_meta_cost: Number(profitRow.total_meta_cost || 0),
        total_profit: Number((Number(profitRow.total_billed || 0) - Number(profitRow.total_meta_cost || 0)).toFixed(2)),
      },
      payments: rows.map((r) => ({
        ...r,
        amount: Number(r.amount || 0),
        base_amount: Number(r.base_amount || r.amount || 0),
        gst_percent: Number(r.gst_percent || 0),
        gst_amount: Number(r.gst_amount || 0),
        total_amount: Number(r.total_amount || r.amount || 0),
      })),
    });
  } catch (e) { next(e); }
});

// 9b. Super Admin: Dedicated WhatsApp Setup / Platform Charges Ledger
router.get('/setup-charges', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const where = ["p.purpose='onboarding'", "p.status='paid'"];
    const args = [];
    if (q) {
      const like = `%${q}%`;
      where.push(
        '(t.name LIKE ? OR t.business_name LIKE ? OR t.contact_full_name LIKE ? OR t.contact_mobile LIKE ? OR t.contact_email LIKE ? OR t.gstin LIKE ? OR p.razorpay_payment_id LIKE ?)'
      );
      args.push(like, like, like, like, like, like, like);
    }

    const [rows] = await pool.query(
      `SELECT
        p.id, p.tenant_id, p.base_amount, p.total_amount, p.amount, p.method, p.status,
        p.razorpay_order_id, p.razorpay_payment_id, p.notes, p.paid_at, p.created_at,
        t.name AS tenant_name, t.business_name, t.status AS tenant_status, t.wallet_balance,
        t.contact_full_name, t.contact_mobile, t.contact_email,
        t.gstin, t.pan_number, t.business_address, t.website,
        (SELECT u.name FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id ASC LIMIT 1) AS owner_name,
        (SELECT u.email FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id ASC LIMIT 1) AS owner_email
       FROM payments p
       LEFT JOIN tenants t ON t.id = p.tenant_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.id DESC LIMIT 300`,
      args
    );

    const [[agg]] = await pool.query(
      `SELECT
        COUNT(*) AS total_clients,
        COALESCE(SUM(CASE WHEN total_amount > 0 THEN total_amount ELSE amount END), 0) AS total_gross,
        COALESCE(SUM(base_amount), 0) AS total_wallet_credited,
        COALESCE(SUM(GREATEST(0, (CASE WHEN total_amount > 0 THEN total_amount ELSE amount END) - base_amount)), 0) AS total_setup_charges,
        COALESCE(SUM(CASE WHEN COALESCE(paid_at, created_at) >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
          THEN GREATEST(0, (CASE WHEN total_amount > 0 THEN total_amount ELSE amount END) - base_amount) ELSE 0 END), 0) AS month_setup_charges,
        COALESCE(SUM(CASE WHEN COALESCE(paid_at, created_at) >= DATE_FORMAT(CURDATE(), '%Y-%m-01') THEN 1 ELSE 0 END), 0) AS month_clients
       FROM payments
       WHERE purpose='onboarding' AND status='paid'`
    );

    res.json({
      totals: {
        total_setup_charges: Number(Number(agg.total_setup_charges || 0).toFixed(2)),
        month_setup_charges: Number(Number(agg.month_setup_charges || 0).toFixed(2)),
        total_gross: Number(Number(agg.total_gross || 0).toFixed(2)),
        total_wallet_credited: Number(Number(agg.total_wallet_credited || 0).toFixed(2)),
        total_clients: Number(agg.total_clients || 0),
        month_clients: Number(agg.month_clients || 0),
      },
      records: rows.map((r) => {
        const totalPaid = Number(r.total_amount || r.amount || 0);
        const walletCredited = Number(r.base_amount || 0);
        const setupCharge = Number(Math.max(0, totalPaid - walletCredited).toFixed(2));
        return {
          id: r.id,
          tenant_id: r.tenant_id,
          invoice_no: `INV-${String(r.id).padStart(4, '0')}`,
          business_name: r.business_name || r.tenant_name || `Workspace #${r.tenant_id}`,
          owner_name: r.contact_full_name || r.owner_name || '—',
          phone: r.contact_mobile || '—',
          email: r.contact_email || r.owner_email || '—',
          gstin: r.gstin || '',
          pan_number: r.pan_number || '',
          business_address: r.business_address || '',
          tenant_status: r.tenant_status || 'active',
          wallet_balance: Number(r.wallet_balance || 0),
          total_paid: totalPaid,
          wallet_credited: walletCredited,
          setup_charge: setupCharge,
          method: r.method || 'razorpay',
          razorpay_payment_id: r.razorpay_payment_id || '',
          razorpay_order_id: r.razorpay_order_id || '',
          notes: r.notes || '',
          paid_at: r.paid_at || r.created_at,
        };
      }),
    });
  } catch (e) { next(e); }
});

router.post('/payments/manual', async (req, res, next) => {
  try {
    const { tenant_id, plan_id, amount, period_days = 30, notes } = req.body || {};
    if (!tenant_id) return res.status(400).json({ error: 'Select a client workspace.' });
    const [[t]] = await pool.query('SELECT id, plan_id FROM tenants WHERE id=?', [tenant_id]);
    if (!t) return res.status(404).json({ error: 'Workspace not found.' });

    const targetPlanId = plan_id ? Number(plan_id) : t.plan_id;
    const [[plan]] = targetPlanId ? await pool.query('SELECT id, name, price_monthly FROM plans WHERE id=?', [targetPlanId]) : [[null]];
    const amt = amount !== undefined && amount !== '' ? Math.max(0, Number(amount)) : Number(plan?.price_monthly || 0);
    const days = Math.max(1, Number(period_days || 30));

    const [ins] = await pool.query(
      `INSERT INTO payments (tenant_id, plan_id, plan_name, amount, currency, method, status, period_days, notes, paid_at)
       VALUES (?,?,?,?,?,'manual','paid',?,?,NOW())`,
      [t.id, plan?.id || null, plan?.name || 'Custom', amt, 'INR', days, notes ? String(notes).trim().slice(0, 250) : 'Manual payment']
    );
    const nextExpiry = await extendTenantSubscription(t.id, plan?.id || null, days);
    res.json({ id: ins.insertId, expires_at: nextExpiry });
  } catch (e) { next(e); }
});

// 10. Landing Page & Multi-Step Onboarding Funnel Tracker (Leads CRM)
router.get('/leads', async (req, res, next) => {
  try {
    const status = req.query.status;
    const step = req.query.step;
    const conds = [];
    const args = [];
    if (status && ['new', 'contacted', 'onboarded', 'closed'].includes(status)) {
      conds.push('l.status=?');
      args.push(status);
    }
    if (step === 'in_progress') {
      conds.push("l.current_step IN ('otp_sent','otp_verified','business_filled','payment_pending')");
    } else if (step && ['otp_sent', 'otp_verified', 'business_filled', 'payment_pending', 'completed'].includes(step)) {
      conds.push('l.current_step=?');
      args.push(step);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT l.*, t.status AS tenant_status, t.wallet_balance AS tenant_wallet_balance
       FROM onboarding_leads l
       LEFT JOIN tenants t ON t.id = l.tenant_id
       ${where}
       ORDER BY l.updated_at DESC, l.id DESC
       LIMIT 250`,
      args
    );
    const [[counts]] = await pool.query(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(status='new'), 0) AS new_count,
        COALESCE(SUM(status='contacted'), 0) AS contacted_count,
        COALESCE(SUM(status='onboarded' OR current_step='completed'), 0) AS onboarded_count,
        COALESCE(SUM(current_step IN ('otp_sent','otp_verified','business_filled','payment_pending')), 0) AS in_progress_count,
        COALESCE(SUM(current_step='otp_sent'), 0) AS otp_sent_count,
        COALESCE(SUM(current_step='otp_verified'), 0) AS otp_verified_count,
        COALESCE(SUM(current_step='business_filled'), 0) AS business_filled_count,
        COALESCE(SUM(current_step='payment_pending'), 0) AS payment_pending_count,
        COALESCE(SUM(current_step='completed'), 0) AS completed_count
       FROM onboarding_leads`
    );
    res.json({
      counts: {
        total: Number(counts.total || 0),
        new: Number(counts.new_count || 0),
        contacted: Number(counts.contacted_count || 0),
        onboarded: Number(counts.onboarded_count || 0),
        in_progress: Number(counts.in_progress_count || 0),
        otp_sent: Number(counts.otp_sent_count || 0),
        otp_verified: Number(counts.otp_verified_count || 0),
        business_filled: Number(counts.business_filled_count || 0),
        payment_pending: Number(counts.payment_pending_count || 0),
        completed: Number(counts.completed_count || 0),
      },
      leads: rows.map((r) => ({
        ...r,
        tenant_wallet_balance: r.tenant_wallet_balance !== null && r.tenant_wallet_balance !== undefined ? Number(r.tenant_wallet_balance) : null,
      })),
    });
  } catch (e) { next(e); }
});

router.patch('/leads/:id', async (req, res, next) => {
  try {
    const { status, admin_notes } = req.body || {};
    const sets = []; const vals = [];
    if (status && ['new', 'contacted', 'onboarded', 'closed'].includes(status)) {
      sets.push('status=?'); vals.push(status);
    }
    if (admin_notes !== undefined) {
      sets.push('admin_notes=?'); vals.push(String(admin_notes || '').trim().slice(0, 500) || null);
    }
    if (!sets.length) return res.status(400).json({ error: 'No changes provided.' });
    await pool.query(`UPDATE onboarding_leads SET ${sets.join(', ')} WHERE id=?`, [...vals, Number(req.params.id)]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.delete('/leads/:id', async (req, res, next) => {
  try {
    await pool.query('DELETE FROM onboarding_leads WHERE id=?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// 11. Super Admin System WhatsApp (OTP & Platform Onboarding Notifications)
router.get('/system-whatsapp', async (req, res, next) => {
  try {
    res.json(await sysWa.getSystemWaConfig(false));
  } catch (e) { next(e); }
});

router.patch('/system-whatsapp', async (req, res, next) => {
  try {
    res.json(await sysWa.updateSystemWaConfig(req.body || {}));
  } catch (e) { next(e); }
});

router.post('/system-whatsapp/test-connection', async (req, res) => {
  try {
    const info = await sysWa.testSystemWaConnection(req.body || {});
    res.json(info);
  } catch (e) {
    res.status(400).json({ error: e.message || 'Meta API connection failed.' });
  }
});

router.post('/system-whatsapp/templates', async (req, res) => {
  try {
    const templates = await sysWa.fetchSystemTemplates(req.body || {});
    res.json({ templates });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Could not fetch approved templates.' });
  }
});

router.post('/system-whatsapp/test-send', async (req, res) => {
  try {
    const { kind = 'otp', phone, country_code = '91' } = req.body || {};
    const cleanPhone = sysWa.normalizePhone(phone, country_code);
    if (cleanPhone.length < 10 || cleanPhone.length > 15) {
      return res.status(400).json({ error: 'Enter a valid recipient WhatsApp number (10–15 digits).' });
    }
    if (kind === 'otp') {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      await sysWa.sendSystemOtp(cleanPhone, code);
      return res.json({ ok: true, message: `Test OTP (${code}) sent to +${cleanPhone}` });
    }
    if (kind === 'verified') {
      const r = await sysWa.sendSystemVerifiedNotice(cleanPhone, { force: true });
      if (r?.skipped) return res.status(400).json({ error: 'Verified message is empty or System WhatsApp not configured.' });
      return res.json({ ok: true, message: `Test Verified message sent to +${cleanPhone} (${r.mode})` });
    }
    if (kind === 'success') {
      const r = await sysWa.sendSystemOnboardingSuccess(
        cleanPhone,
        { name: 'Test User', business: 'Demo Enterprise Pvt Ltd', ref: 'REQ-0001', email: 'demo@example.com' },
        { force: true }
      );
      if (r?.skipped) return res.status(400).json({ error: 'Success message is empty or System WhatsApp not configured.' });
      return res.json({ ok: true, message: `Test Success message sent to +${cleanPhone} (${r.mode})` });
    }
    return res.status(400).json({ error: 'Unknown test message kind.' });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Failed to send test message.' });
  }
});

// 12. Super Admin: Global & Per-Client Meta Webhook Setup
router.get('/webhook-config', async (req, res, next) => {
  try {
    res.json(await whCfg.getGlobalWebhookConfig(false));
  } catch (e) { next(e); }
});

router.patch('/webhook-config', async (req, res, next) => {
  try {
    res.json(await whCfg.updateGlobalWebhookConfig(req.body || {}));
  } catch (e) { next(e); }
});

router.get('/tenants/:id/webhook-config', async (req, res, next) => {
  try {
    res.json(await whCfg.getTenantWebhookConfig(Number(req.params.id), false));
  } catch (e) { next(e); }
});

router.patch('/tenants/:id/webhook-config', async (req, res, next) => {
  try {
    res.json(await whCfg.updateTenantWebhookConfig(Number(req.params.id), req.body || {}));
  } catch (e) { next(e); }
});

module.exports = router;
