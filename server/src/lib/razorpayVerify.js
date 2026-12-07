const crypto = require('crypto');
const pool = require('../db');
const { invalidateTenantCache } = require('./tenant');
const { creditWallet } = require('./wallet');
const { sendSystemOnboardingSuccess, normalizePhone } = require('./systemWhatsapp');

// Layer 1: Cryptographic HMAC-SHA256 signature verification (timing-safe)
function verifyCheckoutSignature({ orderId, paymentId, signature, keySecret }) {
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Webhook X-Razorpay-Signature verification (timing-safe)
function verifyWebhookSignature(rawBody, signatureHeader, webhookSecret) {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signatureHeader));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Layer 2: Live Server-to-Server Razorpay API check (status + order_id + exact paise amount)
async function fetchAndVerifyRazorpayPayment(rzp, { orderId, paymentId, expectedAmountInr }) {
  const auth = Buffer.from(`${rzp.key_id}:${rzp.key_secret}`).toString('base64');
  const r = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    method: 'GET',
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(15000),
  });
  const gwPay = await r.json().catch(() => ({}));
  if (!r.ok || !gwPay.id) {
    throw new Error(gwPay?.error?.description || 'Could not confirm payment status with Razorpay gateway.');
  }

  if (orderId && gwPay.order_id && gwPay.order_id !== orderId) {
    throw new Error('Payment order ID mismatch with Razorpay gateway.');
  }
  if (String(gwPay.currency || '').toUpperCase() !== 'INR') {
    throw new Error(`Unexpected payment currency from Razorpay (${gwPay.currency}).`);
  }

  const expectedPaise = Math.round(Number(expectedAmountInr || 0) * 100);
  if (expectedPaise > 0 && Number(gwPay.amount) !== expectedPaise) {
    throw new Error(`Paid amount mismatch (expected ₹${expectedAmountInr}, Razorpay received ₹${(Number(gwPay.amount) / 100).toFixed(2)}).`);
  }

  // If account has manual capture enabled, automatically capture authorized payment right now
  let status = String(gwPay.status || '').toLowerCase();
  if (status === 'authorized') {
    const capRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/capture`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: Number(gwPay.amount), currency: 'INR' }),
      signal: AbortSignal.timeout(15000),
    });
    const capData = await capRes.json().catch(() => ({}));
    if (capRes.ok && String(capData.status || '').toLowerCase() === 'captured') {
      status = 'captured';
    }
  }

  if (status !== 'captured') {
    throw new Error(`Payment is not captured on Razorpay yet (current status: ${status || 'unknown'}).`);
  }

  return gwPay;
}

// Shared Atomic Idempotent Settlement for BOTH /verify AND /webhook/razorpay (Zero double-credit!)
async function settlePaymentRecord(pay, razorpayPaymentId, { io = null, leadId = null, source = 'verify' } = {}) {
  const [upd] = await pool.query(
    `UPDATE payments SET status='paid', razorpay_payment_id=?, paid_at=NOW() WHERE id=? AND status != 'paid'`,
    [razorpayPaymentId, pay.id]
  );

  if (upd.affectedRows === 0) {
    const [[t]] = await pool.query('SELECT wallet_balance FROM tenants WHERE id=?', [pay.tenant_id]);
    return {
      alreadySettled: true,
      wallet_balance: Number(t?.wallet_balance || 0),
      whatsapp_sent: false,
    };
  }

  const totalPaid = Number(pay.total_amount || pay.amount || 0);
  const walletCredit = Number(pay.base_amount || 0);

  if (pay.purpose === 'onboarding') {
    const setupFee = Number(Math.max(0, totalPaid - walletCredit).toFixed(2));
    await pool.query(
      `UPDATE tenants SET status='active', notes=CONCAT('Activated via Razorpay (', ?, ') #', ?, ' · Paid ₹', ?, ' (Setup ₹', ?, ' + Wallet ₹', ?, ')') WHERE id=?`,
      [source, razorpayPaymentId, totalPaid, setupFee, walletCredit, pay.tenant_id]
    );
    invalidateTenantCache(pay.tenant_id);

    let newBalance = 0;
    if (walletCredit > 0) {
      const cred = await creditWallet(pay.tenant_id, {
        amount: walletCredit,
        type: 'credit',
        category: 'RECHARGE',
        refType: 'payment',
        refId: String(pay.id),
        note: `Wallet Recharge via Onboarding (Paid ₹${totalPaid} − WhatsApp Setup ₹${setupFee} · #INV-${String(pay.id).padStart(4, '0')})`,
        io,
      });
      newBalance = cred.balance;
    }

    const [[tenant]] = await pool.query(
      'SELECT id, name, business_name, contact_full_name, contact_mobile, contact_email FROM tenants WHERE id=?',
      [pay.tenant_id]
    );

    if (leadId) {
      await pool.query(
        `UPDATE onboarding_leads SET status='onboarded', current_step='completed', tenant_id=? WHERE id=?`,
        [pay.tenant_id, leadId]
      ).catch(() => {});
    } else {
      const [uByTenant] = await pool.query(
        `UPDATE onboarding_leads SET status='onboarded', current_step='completed' WHERE tenant_id=?`,
        [pay.tenant_id]
      ).catch(() => [{ affectedRows: 0 }]);
      if (!uByTenant?.affectedRows && tenant?.contact_email) {
        await pool.query(
          `UPDATE onboarding_leads SET status='onboarded', current_step='completed', tenant_id=? WHERE email=? AND current_step != 'completed' ORDER BY id DESC LIMIT 1`,
          [pay.tenant_id, tenant.contact_email]
        ).catch(() => {});
      }
    }

    // Send Super Admin's configured WhatsApp Welcome/Success message
    let whatsappSent = false;
    const cleanPhone = normalizePhone(tenant?.contact_mobile || '', '');
    if (cleanPhone.length >= 10) {
      try {
        const sentRes = await sendSystemOnboardingSuccess(cleanPhone, {
          name: tenant?.contact_full_name || tenant?.name || 'Customer',
          business: tenant?.business_name || tenant?.name || 'Workspace',
          ref: `INV-${String(pay.id).padStart(4, '0')}`,
          email: tenant?.contact_email || '',
        });
        whatsappSent = !!sentRes?.sent;
      } catch { /* non-blocking */ }
    }

    if (io) {
      io.to('super_admin').emit('lead:new', {
        tenant_id: pay.tenant_id,
        full_name: tenant?.contact_full_name || '',
        business_name: tenant?.business_name || tenant?.name || '',
        status: 'active',
        paid: totalPaid,
        source,
      });
    }

    return {
      alreadySettled: false,
      wallet_balance: newBalance,
      wallet_credit: walletCredit,
      setup_fee: setupFee,
      total_amount: totalPaid,
      whatsapp_sent: whatsappSent,
    };
  }

  // Standard Prepaid Wallet Recharge
  let newBalance = 0;
  if (walletCredit > 0) {
    const cred = await creditWallet(pay.tenant_id, {
      amount: walletCredit,
      type: 'credit',
      category: 'RECHARGE',
      refType: 'payment',
      refId: String(pay.id),
      note: `Wallet Recharge (#INV-${String(pay.id).padStart(4, '0')} · Razorpay${source === 'webhook' ? ' Webhook' : ''})`,
      io,
    });
    newBalance = cred.balance;
  }

  return {
    alreadySettled: false,
    wallet_balance: newBalance,
    wallet_credit: walletCredit,
    total_amount: totalPaid,
    whatsapp_sent: false,
  };
}

module.exports = {
  verifyCheckoutSignature,
  verifyWebhookSignature,
  fetchAndVerifyRazorpayPayment,
  settlePaymentRecord,
};
