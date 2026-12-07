const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../db');
const { sign } = require('../lib/auth');
const { getTenantWithPlan, invalidateTenantCache } = require('../lib/tenant');
const { getPlatformSettings, getRazorpayConfig, getTenantRates } = require('../lib/wallet');
const {
  verifyCheckoutSignature,
  fetchAndVerifyRazorpayPayment,
  settlePaymentRecord,
} = require('../lib/razorpayVerify');
const {
  normalizePhone,
  getSystemWaConfig,
  sendSystemOtp,
  sendSystemVerifiedNotice,
  sendSystemOnboardingSuccess,
} = require('../lib/systemWhatsapp');

const router = express.Router();

const jwtSecret = () => process.env.JWT_SECRET || 'dev-secret';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const STEP_RANK = { otp_sent: 1, otp_verified: 2, business_filled: 3, payment_pending: 4, completed: 5 };

async function upsertOnboardingLead(mobileDisplay, patch = {}, leadId = null, conn = pool) {
  let row = null;
  if (leadId) {
    const [[byId]] = await conn.query('SELECT id, current_step FROM onboarding_leads WHERE id=? LIMIT 1', [Number(leadId)]);
    if (byId) row = byId;
  }
  if (!row) {
    const [[byMob]] = await conn.query(
      "SELECT id, current_step FROM onboarding_leads WHERE mobile=? AND current_step != 'completed' ORDER BY id DESC LIMIT 1",
      [mobileDisplay]
    );
    if (byMob) row = byMob;
  }

  const nextStep = patch.current_step;
  if (row) {
    const sets = [];
    const vals = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) continue;
      if (k === 'current_step') {
        const curRank = STEP_RANK[row.current_step] || 0;
        const nextRank = STEP_RANK[v] || 0;
        if (nextRank < curRank) continue; // never regress step backwards
      }
      sets.push(`${k}=?`);
      vals.push(v);
    }
    if (sets.length) {
      await conn.query(`UPDATE onboarding_leads SET ${sets.join(', ')} WHERE id=?`, [...vals, row.id]);
    }
    return row.id;
  }

  const [ins] = await conn.query(
    `INSERT INTO onboarding_leads
      (tenant_id, full_name, mobile, mobile_verified, email, business_name, industry, gstin, pan_number, business_address, website, monthly_volume, message, current_step, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      patch.tenant_id || null,
      patch.full_name || '',
      mobileDisplay,
      patch.mobile_verified ? 1 : 0,
      patch.email || '',
      patch.business_name || '',
      patch.industry || null,
      patch.gstin || null,
      patch.pan_number || null,
      patch.business_address || null,
      patch.website || null,
      patch.monthly_volume || null,
      patch.message || null,
      nextStep || 'otp_sent',
      patch.status || 'new',
    ]
  );
  return ins.insertId;
}

function validateMobileNumber(cleanPhone, countryCode = '91') {
  const cc = String(countryCode || '91').replace(/\D+/g, '');
  if (!cleanPhone || cleanPhone.length < 10 || cleanPhone.length > 15) {
    return 'Please enter a valid WhatsApp mobile number (10–15 digits).';
  }
  if (cc === '91' && !/^91[6-9]\d{9}$/.test(cleanPhone)) {
    return 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.';
  }
  return null;
}

function hashOtp(phone, code) {
  return crypto.createHmac('sha256', jwtSecret()).update(`${phone}:${code}`).digest('hex');
}

function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'workspace';
}

async function uniqueSlug(conn, base) {
  const s = slugify(base);
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? s : `${s}-${Math.floor(100 + Math.random() * 900)}`;
    const [[dup]] = await conn.query('SELECT id FROM tenants WHERE slug=?', [candidate]);
    if (!dup) return candidate;
  }
  return `${s}-${Date.now().toString(36)}`;
}

// Simple in-memory rate limiters
const leadHits = new Map();
const otpHits = new Map();
function checkLimit(map, ip, max, winMs = 15 * 60 * 1000) {
  const now = Date.now();
  const list = (map.get(ip) || []).filter((t) => now - t < winMs);
  if (list.length >= max) return false;
  list.push(now);
  map.set(ip, list);
  return true;
}

function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || 'unknown';
}

function verifyPayToken(token) {
  if (!token) return null;
  try {
    const decoded = jwt.verify(String(token), jwtSecret());
    if (decoded?.purpose !== 'onboarding_pay' || !decoded?.tenant_id || !decoded?.user_id) return null;
    return decoded;
  } catch {
    return null;
  }
}

// Public company brand name (no sensitive data, no pricing on Landing Page)
router.get('/brand', async (req, res) => {
  try {
    const [[row]] = await pool.query("SELECT v FROM platform_settings WHERE k='company_name' LIMIT 1");
    res.json({ company_name: row?.v || 'FSR WhatsApp Sender' });
  } catch {
    res.json({ company_name: 'FSR WhatsApp Sender' });
  }
});

// Public onboarding wizard configuration (never leaks secrets)
router.get('/onboarding-config', async (req, res) => {
  try {
    const [cfg, platform, rzp] = await Promise.all([
      getSystemWaConfig(false),
      getPlatformSettings(),
      getRazorpayConfig(),
    ]);
    const ob = platform.onboarding || { enabled: true, total_amount: 12000, setup_fee: 3500, wallet_credit: 8500 };
    res.json({
      company_name: cfg.company_name,
      whatsapp_otp_enabled: cfg.enabled,
      system_wa_configured: cfg.configured,
      display_phone: cfg.display_phone || '',
      screen_success_title: cfg.screen_success_title,
      screen_success_msg: cfg.screen_success_msg,
      onboarding: {
        enabled: !!ob.enabled,
        total_amount: Number(ob.total_amount || 0),
        setup_fee: Number(ob.setup_fee || 0),
        wallet_credit: Number(ob.wallet_credit || 0),
        razorpay_enabled: !!rzp.enabled,
      },
    });
  } catch {
    res.json({
      company_name: 'FSR WhatsApp Sender',
      whatsapp_otp_enabled: false,
      system_wa_configured: false,
      display_phone: '',
      screen_success_title: 'Onboarding Complete!',
      screen_success_msg: 'Your WhatsApp Business workspace is active and ready to use.',
      onboarding: { enabled: true, total_amount: 12000, setup_fee: 3500, wallet_credit: 8500, razorpay_enabled: false },
    });
  }
});

// Step 1a: Send 6-digit OTP to user's WhatsApp via Super Admin's System WhatsApp number
router.post('/onboarding/send-otp', async (req, res) => {
  try {
    const ip = getClientIp(req);
    if (!checkLimit(otpHits, ip, 12, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes and try again.' });
    }

    const cfg = await getSystemWaConfig(false);
    if (!cfg.configured) {
      return res.status(400).json({
        error: 'System WhatsApp is not configured yet. Please configure Phone Number ID & Access Token in Super Admin -> System WhatsApp.',
      });
    }
    if (!cfg.enabled) {
      return res.status(400).json({
        error: 'WhatsApp OTP verification is currently paused in Super Admin -> System WhatsApp.',
      });
    }

    const { country_code = '91', mobile, phone } = req.body || {};
    const cleanPhone = normalizePhone(phone || mobile, country_code);
    const phoneErr = validateMobileNumber(cleanPhone, country_code);
    if (phoneErr) {
      return res.status(400).json({ error: phoneErr });
    }

    // 30-second resend cooldown per phone number
    const [[recent]] = await pool.query(
      `SELECT id, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS age_sec
       FROM onboarding_otps WHERE phone=? ORDER BY id DESC LIMIT 1`,
      [cleanPhone]
    );
    if (recent && Number(recent.age_sec) < 30) {
      const wait = Math.max(1, 30 - Number(recent.age_sec));
      return res.status(429).json({ error: `Please wait ${wait}s before requesting a new OTP.`, cooldown: wait });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = hashOtp(cleanPhone, code);

    const [ins] = await pool.query(
      `INSERT INTO onboarding_otps (phone, code_hash, expires_at)
       VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))`,
      [cleanPhone, codeHash]
    );

    try {
      await sendSystemOtp(cleanPhone, code);
    } catch (waErr) {
      await pool.query('DELETE FROM onboarding_otps WHERE id=?', [ins.insertId]).catch(() => {});
      return res.status(400).json({
        error: `Could not send WhatsApp OTP: ${waErr.message}`,
      });
    }

    // Track Step 1a: OTP Sent immediately in onboarding_leads
    const leadId = await upsertOnboardingLead(`+${cleanPhone}`, {
      current_step: 'otp_sent',
      mobile_verified: 0,
    }).catch(() => null);
    const io = req.app.get('io');
    if (io && leadId) {
      io.to('super_admin').emit('lead:new', { id: leadId, mobile: `+${cleanPhone}`, current_step: 'otp_sent' });
    }

    res.json({
      ok: true,
      phone: cleanPhone,
      lead_id: leadId,
      expires_in: 600,
      cooldown: 30,
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Failed to send OTP.' });
  }
});

// Step 1b: Verify 6-digit OTP and optionally send "Verified" WhatsApp message
router.post('/onboarding/verify-otp', async (req, res) => {
  try {
    const { country_code = '91', mobile, phone, code } = req.body || {};
    const cleanPhone = normalizePhone(phone || mobile, country_code);
    const cleanCode = String(code || '').replace(/\D+/g, '');

    if (cleanPhone.length < 10 || cleanCode.length !== 6) {
      return res.status(400).json({ error: 'Please enter the 6-digit OTP sent to your WhatsApp.' });
    }

    const [[row]] = await pool.query(
      `SELECT id, code_hash, attempts, (expires_at > NOW()) AS not_expired
       FROM onboarding_otps
       WHERE phone=? AND verified_at IS NULL
       ORDER BY id DESC LIMIT 1`,
      [cleanPhone]
    );

    if (!row) {
      return res.status(400).json({ error: 'No active OTP found for this number. Please request a new OTP.' });
    }
    if (!row.not_expired) {
      return res.status(400).json({ error: 'OTP has expired. Please request a new OTP.' });
    }
    if (Number(row.attempts) >= 5) {
      return res.status(400).json({ error: 'Too many incorrect attempts. Please request a new OTP.' });
    }

    const expected = Buffer.from(row.code_hash, 'hex');
    const actual = Buffer.from(hashOtp(cleanPhone, cleanCode), 'hex');
    const valid = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

    if (!valid) {
      const nextAttempts = Number(row.attempts) + 1;
      await pool.query('UPDATE onboarding_otps SET attempts=? WHERE id=?', [nextAttempts, row.id]);
      const left = Math.max(0, 5 - nextAttempts);
      return res.status(400).json({
        error: left > 0 ? `Incorrect OTP. ${left} attempt${left === 1 ? '' : 's'} remaining.` : 'Too many incorrect attempts. Please request a new OTP.',
      });
    }

    await pool.query('UPDATE onboarding_otps SET verified_at=NOW() WHERE id=?', [row.id]);

    // Track Step 1b: OTP Verified -> visitor is now on Step 2 (Business Details)
    const leadId = await upsertOnboardingLead(`+${cleanPhone}`, {
      current_step: 'otp_verified',
      mobile_verified: 1,
    }, req.body?.lead_id || null).catch(() => null);

    const verifyToken = jwt.sign(
      { purpose: 'onboarding_otp', phone: cleanPhone, lead_id: leadId },
      jwtSecret(),
      { expiresIn: '60m' }
    );

    let verifiedMsgSent = false;
    try {
      const sentRes = await sendSystemVerifiedNotice(cleanPhone);
      verifiedMsgSent = !!sentRes?.sent;
    } catch {
      // Never block OTP verification if optional WhatsApp verified message fails
    }

    const io = req.app.get('io');
    if (io && leadId) {
      io.to('super_admin').emit('lead:new', { id: leadId, mobile: `+${cleanPhone}`, current_step: 'otp_verified' });
    }

    res.json({
      ok: true,
      phone: cleanPhone,
      lead_id: leadId,
      verify_token: verifyToken,
      verified_msg_sent: verifiedMsgSent,
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Verification failed.' });
  }
});

// Step 2 -> Auto-save Business & KYC details as soon as user clicks Next
router.post('/onboarding/save-business', async (req, res) => {
  try {
    const {
      verify_token, business_name, industry, gstin, pan_number,
      business_address, website, monthly_volume,
    } = req.body || {};

    let decoded = null;
    if (verify_token) {
      try {
        const d = jwt.verify(String(verify_token), jwtSecret());
        if (d?.purpose === 'onboarding_otp' && d?.phone) decoded = d;
      } catch { /* invalid */ }
    }
    if (!decoded) {
      return res.status(401).json({ error: 'OTP verification session expired. Please verify your WhatsApp number again.' });
    }

    const cleanBiz = String(business_name || '').trim().slice(0, 160);
    const cleanGst = String(gstin || '').trim().toUpperCase().slice(0, 30);
    const cleanPan = String(pan_number || '').trim().toUpperCase().slice(0, 20) || null;
    if (!cleanBiz) return res.status(400).json({ error: 'Company / Business Name is required.' });
    if (!GSTIN_RE.test(cleanGst)) return res.status(400).json({ error: 'Valid 15-character GST Number is required.' });
    if (cleanPan && !PAN_RE.test(cleanPan)) return res.status(400).json({ error: 'Invalid PAN Number format.' });

    const leadId = await upsertOnboardingLead(`+${decoded.phone}`, {
      mobile_verified: 1,
      business_name: cleanBiz,
      industry: String(industry || '').trim().slice(0, 80) || null,
      gstin: cleanGst,
      pan_number: cleanPan,
      business_address: String(business_address || '').trim().slice(0, 500) || null,
      website: String(website || '').trim().slice(0, 255) || null,
      monthly_volume: String(monthly_volume || '').trim().slice(0, 60) || null,
      current_step: 'business_filled',
    }, decoded.lead_id || null);

    const io = req.app.get('io');
    if (io) {
      io.to('super_admin').emit('lead:new', { id: leadId, business_name: cleanBiz, current_step: 'business_filled' });
    }

    res.json({ ok: true, lead_id: leadId });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Could not save business details.' });
  }
});

// Step 3 -> Register Workspace (Inactive if Onboarding Payment required; Active + Auto-Login if free)
router.post('/onboarding/complete', async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    const ip = getClientIp(req);
    if (!checkLimit(leadHits, ip, 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many requests. Please try again in a few minutes.' });
    }

    const {
      full_name, country_code = '91', mobile, email, password,
      business_name, industry, gstin, pan_number, business_address,
      website, monthly_volume, message, verify_token,
    } = req.body || {};

    const cleanName = String(full_name || '').trim().slice(0, 120);
    const cleanPhone = normalizePhone(mobile, country_code);
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 150);
    const cleanPassword = String(password || '');
    const cleanBiz = String(business_name || '').trim().slice(0, 160);
    const cleanGst = String(gstin || '').trim().toUpperCase().slice(0, 30) || null;
    const cleanPan = String(pan_number || '').trim().toUpperCase().slice(0, 20) || null;
    const cleanAddr = String(business_address || '').trim().slice(0, 500) || null;
    const cleanSite = String(website || '').trim().slice(0, 255) || null;
    const cleanInd = String(industry || '').trim().slice(0, 80) || null;
    const cleanVol = String(monthly_volume || '').trim().slice(0, 60) || null;
    const cleanMsg = String(message || '').trim().slice(0, 1500) || null;

    if (!cleanName || !cleanBiz) {
      return res.status(400).json({ error: 'Please fill Business Name and Full Name.' });
    }
    const phoneErr = validateMobileNumber(cleanPhone, country_code);
    if (phoneErr) {
      return res.status(400).json({ error: phoneErr });
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid Business Email address (e.g. name@company.com).' });
    }
    if (!cleanGst || !GSTIN_RE.test(cleanGst)) {
      return res.status(400).json({ error: 'Valid 15-character GST Number is required (e.g. 27ABCDE1234F1Z5).' });
    }
    if (cleanPan && !PAN_RE.test(cleanPan)) {
      return res.status(400).json({ error: 'Invalid PAN Number format (expected 10 chars, e.g. ABCDE1234F).' });
    }
    if (cleanPassword.length < 6) {
      return res.status(400).json({ error: 'Please create a password of at least 6 characters.' });
    }

    // Strict OTP verification token check — NEVER allow bypassing WhatsApp OTP
    let mobileVerified = false;
    let existingLeadId = null;
    if (verify_token) {
      try {
        const decoded = jwt.verify(String(verify_token), jwtSecret());
        if (decoded?.purpose === 'onboarding_otp' && decoded?.phone === cleanPhone) {
          mobileVerified = true;
          existingLeadId = decoded.lead_id || null;
        }
      } catch {
        // invalid or expired token
      }
    }
    if (!mobileVerified) {
      return res.status(400).json({
        error: 'Your WhatsApp OTP verification is missing or expired. Please verify your mobile number again.',
      });
    }

    const [[dupUser]] = await conn.query('SELECT id FROM users WHERE email=? LIMIT 1', [cleanEmail]);
    if (dupUser) {
      return res.status(409).json({
        error: 'An account with this email already exists. Please use Client Login to sign in.',
      });
    }

    const [platform, rzp, sysWa] = await Promise.all([
      getPlatformSettings(),
      getRazorpayConfig(),
      getSystemWaConfig(false),
    ]);
    const ob = platform.onboarding || { enabled: true, total_amount: 12000, setup_fee: 3500, wallet_credit: 8500 };
    const paymentRequired = !!(ob.enabled && Number(ob.total_amount) > 0);
    const initialStatus = paymentRequired ? 'inactive' : 'active';
    const leadStatus = paymentRequired ? 'new' : 'onboarded';

    const displayMobile = `+${cleanPhone}`;
    const slug = await uniqueSlug(conn, cleanBiz);
    const passwordHash = await bcrypt.hash(cleanPassword, 10);
    const noteSummary = [
      paymentRequired ? `Registered Inactive (Pending Onboarding Payment ₹${ob.total_amount})` : 'Self-onboarded via WhatsApp OTP',
      cleanInd, cleanVol, cleanMsg,
    ].filter(Boolean).join(' · ').slice(0, 250);

    await conn.beginTransaction();

    // 1. Create Client Workspace (Inactive until Razorpay payment succeeds; Active if fee disabled)
    const [tr] = await conn.query(
      `INSERT INTO tenants (
        name, slug, status,
        contact_full_name, contact_mobile, contact_email,
        business_name, gstin, pan_number, business_address, website,
        max_numbers, max_agents, max_contacts, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 3, 10000, ?)`,
      [
        cleanBiz, slug, initialStatus,
        cleanName, displayMobile, cleanEmail,
        cleanBiz, cleanGst, cleanPan, cleanAddr, cleanSite,
        noteSummary,
      ]
    );
    const tenantId = tr.insertId;

    // 2. Create Workspace Admin User
    const [ur] = await conn.query(
      `INSERT INTO users (tenant_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, 'admin')`,
      [tenantId, cleanName, cleanEmail, passwordHash]
    );
    const userId = ur.insertId;

    // 3. Upsert same onboarding_leads row (no duplicate!) with Step 4 Payment Pending or Completed
    const leadId = await upsertOnboardingLead(
      displayMobile,
      {
        tenant_id: tenantId,
        full_name: cleanName,
        mobile_verified: 1,
        email: cleanEmail,
        business_name: cleanBiz,
        industry: cleanInd,
        gstin: cleanGst,
        pan_number: cleanPan,
        business_address: cleanAddr,
        website: cleanSite,
        monthly_volume: cleanVol,
        message: cleanMsg,
        current_step: paymentRequired ? 'payment_pending' : 'completed',
        status: leadStatus,
      },
      existingLeadId,
      conn
    );

    await conn.commit();

    const ref = `REQ-${String(leadId).padStart(4, '0')}`;
    const io = req.app.get('io');
    if (io) {
      io.to('super_admin').emit('lead:new', {
        id: leadId,
        tenant_id: tenantId,
        full_name: cleanName,
        business_name: cleanBiz,
        mobile_verified: true,
        status: initialStatus,
      });
    }

    // If Onboarding Payment is required -> return inactive registration + pay_token for Step 4 Razorpay Checkout
    if (paymentRequired) {
      const payToken = jwt.sign(
        {
          purpose: 'onboarding_pay',
          tenant_id: tenantId,
          user_id: userId,
          lead_id: leadId,
          phone: cleanPhone,
          name: cleanName,
          email: cleanEmail,
          business: cleanBiz,
          ref,
        },
        jwtSecret(),
        { expiresIn: '2h' }
      );

      return res.json({
        ok: true,
        payment_required: true,
        status: 'inactive',
        tenant_id: tenantId,
        ref,
        pay_token: payToken,
        onboarding: {
          total_amount: Number(ob.total_amount),
          setup_fee: Number(ob.setup_fee),
          wallet_credit: Number(ob.wallet_credit),
          razorpay_enabled: !!rzp.enabled,
        },
      });
    }

    // If Onboarding Charge is OFF -> activate immediately, send WhatsApp success & auto-login
    let whatsappSent = false;
    let whatsappError = null;
    try {
      const sentRes = await sendSystemOnboardingSuccess(cleanPhone, {
        name: cleanName,
        business: cleanBiz,
        ref,
        email: cleanEmail,
      });
      whatsappSent = !!sentRes?.sent;
    } catch (waErr) {
      whatsappError = waErr.message;
    }

    let tenant = await getTenantWithPlan(tenantId);
    const w = await getTenantRates(tenantId);
    tenant = { ...tenant, wallet_balance: w.wallet_balance, gstin: w.gstin, rates: w.rates };

    const authUser = {
      id: userId,
      name: cleanName,
      email: cleanEmail,
      role: 'admin',
      tenant_id: tenantId,
    };

    res.json({
      ok: true,
      payment_required: false,
      status: 'active',
      token: sign(authUser),
      user: { ...authUser, tenant },
      tenant_id: tenantId,
      ref,
      mobile_verified: true,
      whatsapp_sent: whatsappSent,
      whatsapp_error: whatsappError,
      screen_success_title: sysWa.screen_success_title,
      screen_success_msg: sysWa.screen_success_msg,
    });
  } catch (e) {
    try { await conn.rollback(); } catch { /* ignore */ }
    next(e);
  } finally {
    conn.release();
  }
});

// Step 4a: Create Razorpay Order for Onboarding Charge (Authoritative DB amounts!)
router.post('/onboarding/payment/order', async (req, res, next) => {
  try {
    const payCtx = verifyPayToken(req.body?.pay_token);
    if (!payCtx) {
      return res.status(401).json({ error: 'Onboarding payment session expired. Please contact support or restart.' });
    }

    const [[t]] = await pool.query('SELECT id, name, status FROM tenants WHERE id=?', [payCtx.tenant_id]);
    if (!t) return res.status(404).json({ error: 'Registered workspace not found.' });
    if (t.status === 'active') {
      return res.status(400).json({ error: 'This workspace is already active! Please sign in via Client Login.' });
    }

    const [platform, rzp] = await Promise.all([getPlatformSettings(), getRazorpayConfig()]);
    if (!rzp.enabled) {
      return res.status(400).json({
        error: 'Online Razorpay checkout is not configured yet in Super Admin -> Payment, Rates & GST.',
      });
    }

    const ob = platform.onboarding || { enabled: true, total_amount: 12000, setup_fee: 3500, wallet_credit: 8500 };
    const totalAmount = Number(ob.total_amount || 0);
    const setupFee = Number(ob.setup_fee || 0);
    const walletCredit = Number(ob.wallet_credit || 0);

    if (totalAmount <= 0) {
      return res.status(400).json({ error: 'Onboarding payment amount is not configured.' });
    }

    const amountPaise = Math.round(totalAmount * 100);
    const auth = Buffer.from(`${rzp.key_id}:${rzp.key_secret}`).toString('base64');
    const r = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: `ob${payCtx.tenant_id}_${Date.now()}`,
        notes: {
          purpose: 'onboarding',
          tenant_id: String(payCtx.tenant_id),
          total_amount: String(totalAmount),
          setup_fee: String(setupFee),
          wallet_credit: String(walletCredit),
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const order = await r.json().catch(() => ({}));
    if (!r.ok || !order.id) {
      return res.status(400).json({ error: order?.error?.description || 'Failed to create Razorpay onboarding order.' });
    }

    await pool.query(
      `INSERT INTO payments (tenant_id, purpose, plan_name, base_amount, gst_percent, gst_amount, total_amount, amount, currency, method, status, period_days, razorpay_order_id, notes)
       VALUES (?, 'onboarding', 'Onboarding Activation', ?, 0, 0, ?, ?, 'INR', 'razorpay', 'created', 0, ?, ?)`,
      [
        payCtx.tenant_id,
        walletCredit,
        totalAmount,
        Math.round(totalAmount),
        order.id,
        `Onboarding ₹${totalAmount} (WhatsApp Setup ₹${setupFee} + Wallet Credit ₹${walletCredit})`,
      ]
    );

    res.json({
      order_id: order.id,
      amount: amountPaise,
      currency: 'INR',
      key_id: rzp.key_id,
      company_name: platform.company_name || 'FSR WhatsApp Sender',
      total_amount: totalAmount,
      setup_fee: setupFee,
      wallet_credit: walletCredit,
      prefill: {
        name: payCtx.name,
        email: payCtx.email,
        contact: `+${payCtx.phone}`,
      },
    });
  } catch (e) { next(e); }
});

// Step 4b: Verify Razorpay Onboarding Payment (HMAC + Live Gateway API Check) -> Activate -> Credit Wallet -> Auto-Login!
router.post('/onboarding/payment/verify', async (req, res, next) => {
  try {
    const payCtx = verifyPayToken(req.body?.pay_token);
    if (!payCtx) {
      return res.status(401).json({ error: 'Onboarding payment session expired.' });
    }

    const rzp = await getRazorpayConfig();
    if (!rzp.enabled) return res.status(400).json({ error: 'Razorpay not configured.' });

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: 'Missing payment verification details.' });
    }

    // Layer 1: HMAC-SHA256 Checkout Signature Check
    if (!verifyCheckoutSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      keySecret: rzp.key_secret,
    })) {
      await pool.query(
        `UPDATE payments SET status='failed' WHERE razorpay_order_id=? AND tenant_id=? AND status='created'`,
        [razorpay_order_id, payCtx.tenant_id]
      );
      return res.status(400).json({ error: 'Payment signature verification failed.' });
    }

    const [[pay]] = await pool.query(
      `SELECT * FROM payments WHERE razorpay_order_id=? AND tenant_id=? AND purpose='onboarding'`,
      [razorpay_order_id, payCtx.tenant_id]
    );
    if (!pay) return res.status(404).json({ error: 'Onboarding payment order not found.' });

    const totalPaid = Number(pay.total_amount || 0);
    const walletCredit = Number(pay.base_amount || 0);
    const setupFee = Number(Math.max(0, totalPaid - walletCredit).toFixed(2));

    // Layer 2: Live Server-to-Server Razorpay Gateway Status & Exact Amount Verification
    if (pay.status !== 'paid') {
      try {
        await fetchAndVerifyRazorpayPayment(rzp, {
          orderId: razorpay_order_id,
          paymentId: razorpay_payment_id,
          expectedAmountInr: totalPaid,
        });
      } catch (gwErr) {
        return res.status(400).json({ error: gwErr.message });
      }
    }

    // Layer 3: Atomic Idempotent Settlement (shared with /webhook/razorpay — zero double-credit!)
    const settled = await settlePaymentRecord(pay, razorpay_payment_id, {
      io: req.app.get('io'),
      leadId: payCtx.lead_id,
      source: 'verify',
    });

    const sysWa = await getSystemWaConfig(false);

    // Hydrate newly active workspace + wallet balance for instant auto-login!
    invalidateTenantCache(payCtx.tenant_id);
    let tenant = await getTenantWithPlan(payCtx.tenant_id);
    const w = await getTenantRates(payCtx.tenant_id);
    tenant = { ...tenant, wallet_balance: w.wallet_balance, gstin: w.gstin, rates: w.rates };

    const authUser = {
      id: payCtx.user_id,
      name: payCtx.name,
      email: payCtx.email,
      role: 'admin',
      tenant_id: payCtx.tenant_id,
    };

    res.json({
      ok: true,
      token: sign(authUser),
      user: { ...authUser, tenant },
      ref: payCtx.ref,
      total_amount: totalPaid,
      setup_fee: setupFee,
      wallet_credit: walletCredit,
      wallet_balance: w.wallet_balance,
      whatsapp_sent: !!settled.whatsapp_sent,
      screen_success_title: sysWa.screen_success_title,
      screen_success_msg: sysWa.screen_success_msg,
    });
  } catch (e) { next(e); }
});

module.exports = router;
