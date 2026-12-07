const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../db');
const { sign } = require('../lib/auth');
const { getTenantWithPlan } = require('../lib/tenant');
const { getTenantRates } = require('../lib/wallet');
const {
  normalizePhone,
  getSystemWaConfig,
  sendSystemOtp,
  sendSystemVerifiedNotice,
  sendSystemOnboardingSuccess,
} = require('../lib/systemWhatsapp');

const router = express.Router();

const jwtSecret = () => process.env.JWT_SECRET || 'dev-secret';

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

// Public company brand name (no sensitive data, no pricing)
router.get('/brand', async (req, res) => {
  try {
    const [[row]] = await pool.query("SELECT v FROM platform_settings WHERE k='company_name' LIMIT 1");
    res.json({ company_name: row?.v || 'FSR WhatsApp Cloud' });
  } catch {
    res.json({ company_name: 'FSR WhatsApp Cloud' });
  }
});

// Public onboarding wizard configuration (never leaks secrets or pricing)
router.get('/onboarding-config', async (req, res) => {
  try {
    const cfg = await getSystemWaConfig(false);
    res.json({
      company_name: cfg.company_name,
      whatsapp_otp_enabled: cfg.enabled,
      system_wa_configured: cfg.configured,
      display_phone: cfg.display_phone || '',
      screen_success_title: cfg.screen_success_title,
      screen_success_msg: cfg.screen_success_msg,
    });
  } catch {
    res.json({
      company_name: 'FSR WhatsApp Cloud',
      whatsapp_otp_enabled: false,
      system_wa_configured: false,
      display_phone: '',
      screen_success_title: 'Onboarding Complete!',
      screen_success_msg: 'Your WhatsApp Business workspace is active and ready to use.',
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
    if (cleanPhone.length < 10 || cleanPhone.length > 15) {
      return res.status(400).json({ error: 'Please enter a valid WhatsApp mobile number (10–15 digits).' });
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

    res.json({
      ok: true,
      phone: cleanPhone,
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

    const verifyToken = jwt.sign(
      { purpose: 'onboarding_otp', phone: cleanPhone },
      jwtSecret(),
      { expiresIn: '30m' }
    );

    let verifiedMsgSent = false;
    try {
      const sentRes = await sendSystemVerifiedNotice(cleanPhone);
      verifiedMsgSent = !!sentRes?.sent;
    } catch {
      // Never block OTP verification if optional WhatsApp verified message fails
    }

    res.json({
      ok: true,
      phone: cleanPhone,
      verify_token: verifyToken,
      verified_msg_sent: verifiedMsgSent,
    });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Verification failed.' });
  }
});

// Step 3 -> Instant Direct Client Onboarding + Auto-Login + WhatsApp Success Message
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

    if (!cleanName || cleanPhone.length < 10 || !cleanEmail.includes('@') || !cleanBiz) {
      return res.status(400).json({ error: 'Please fill Business Name, Full Name, valid Mobile Number, and Business Email.' });
    }
    if (cleanPassword.length < 6) {
      return res.status(400).json({ error: 'Please create a password of at least 6 characters.' });
    }

    // Strict OTP verification token check — NEVER allow bypassing WhatsApp OTP
    let mobileVerified = false;
    if (verify_token) {
      try {
        const decoded = jwt.verify(String(verify_token), jwtSecret());
        if (decoded?.purpose === 'onboarding_otp' && decoded?.phone === cleanPhone) {
          mobileVerified = true;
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

    const displayMobile = `+${cleanPhone}`;
    const slug = await uniqueSlug(conn, cleanBiz);
    const passwordHash = await bcrypt.hash(cleanPassword, 10);
    const noteSummary = [cleanInd, cleanVol, cleanMsg].filter(Boolean).join(' · ').slice(0, 250) || 'Self-onboarded via WhatsApp OTP';

    await conn.beginTransaction();

    // 1. Create active Client Workspace with pre-filled Company Profile & KYC
    const [tr] = await conn.query(
      `INSERT INTO tenants (
        name, slug, status,
        contact_full_name, contact_mobile, contact_email,
        business_name, gstin, pan_number, business_address, website,
        max_numbers, max_agents, max_contacts, notes
      ) VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, 1, 3, 10000, ?)`,
      [
        cleanBiz, slug,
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

    // 3. Log in onboarding_leads as already 'onboarded' for Super Admin visibility
    const [lr] = await conn.query(
      `INSERT INTO onboarding_leads
        (full_name, mobile, mobile_verified, email, business_name, industry, gstin, pan_number, business_address, website, monthly_volume, message, status)
       VALUES (?,?,1,?,?,?,?,?,?,?,?,?,'onboarded')`,
      [
        cleanName, displayMobile, cleanEmail, cleanBiz,
        cleanInd, cleanGst, cleanPan, cleanAddr, cleanSite, cleanVol, cleanMsg,
      ]
    );

    await conn.commit();

    const ref = `REQ-${String(lr.insertId).padStart(4, '0')}`;
    const sysWa = await getSystemWaConfig(false);

    // 4. Send Super Admin's configured WhatsApp Success Message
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

    // 5. Notify Super Admin live
    const io = req.app.get('io');
    if (io) {
      io.to('super_admin').emit('lead:new', {
        id: lr.insertId,
        tenant_id: tenantId,
        full_name: cleanName,
        business_name: cleanBiz,
        mobile_verified: true,
        auto_onboarded: true,
      });
    }

    // 6. Hydrate full auth session payload for instant auto-login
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

module.exports = router;
