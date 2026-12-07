const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const pool = require('../db');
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
      display_phone: cfg.display_phone || '',
      screen_success_title: cfg.screen_success_title,
      screen_success_msg: cfg.screen_success_msg,
    });
  } catch {
    res.json({
      company_name: 'FSR WhatsApp Cloud',
      whatsapp_otp_enabled: false,
      display_phone: '',
      screen_success_title: 'Onboarding Request Submitted!',
      screen_success_msg: 'Our team has received your onboarding details and will contact you shortly.',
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
    if (!cfg.enabled) {
      return res.status(400).json({ error: 'WhatsApp OTP verification is currently disabled by administrator.' });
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
      // Remove unsent OTP record so user can immediately retry without cooldown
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

// Step 3 -> Step 4: Final Onboarding Request submission + WhatsApp Success Message
router.post('/leads', async (req, res, next) => {
  try {
    const ip = getClientIp(req);
    if (!checkLimit(leadHits, ip, 8, 15 * 60 * 1000)) {
      return res.status(429).json({ error: 'Too many requests. Please try again in a few minutes.' });
    }

    const {
      full_name, country_code = '91', mobile, email,
      business_name, industry, gstin, pan_number, business_address,
      website, monthly_volume, message, verify_token,
    } = req.body || {};

    const cleanName = String(full_name || '').trim().slice(0, 120);
    const cleanPhone = normalizePhone(mobile, country_code);
    const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 150);
    const cleanBiz = String(business_name || '').trim().slice(0, 160);
    const cleanGst = String(gstin || '').trim().toUpperCase().slice(0, 32) || null;
    const cleanPan = String(pan_number || '').trim().toUpperCase().slice(0, 20) || null;
    const cleanAddr = String(business_address || '').trim().slice(0, 500) || null;

    if (!cleanName || cleanPhone.length < 10 || !cleanEmail.includes('@') || !cleanBiz) {
      return res.status(400).json({ error: 'Please fill Full Name, valid Mobile Number, Business Email, and Business Name.' });
    }

    const sysWa = await getSystemWaConfig(false);
    let mobileVerified = 0;

    if (verify_token) {
      try {
        const decoded = jwt.verify(String(verify_token), jwtSecret());
        if (decoded?.purpose === 'onboarding_otp' && decoded?.phone === cleanPhone) {
          mobileVerified = 1;
        }
      } catch {
        // invalid or expired token
      }
    }

    if (sysWa.enabled && !mobileVerified) {
      return res.status(400).json({
        error: 'Please verify your WhatsApp mobile number with OTP before submitting.',
      });
    }

    const displayMobile = `+${cleanPhone}`;
    const [r] = await pool.query(
      `INSERT INTO onboarding_leads
        (full_name, mobile, mobile_verified, email, business_name, industry, gstin, pan_number, business_address, website, monthly_volume, message)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        cleanName,
        displayMobile,
        mobileVerified,
        cleanEmail,
        cleanBiz,
        String(industry || '').trim().slice(0, 80) || null,
        cleanGst,
        cleanPan,
        cleanAddr,
        String(website || '').trim().slice(0, 255) || null,
        String(monthly_volume || '').trim().slice(0, 60) || null,
        String(message || '').trim().slice(0, 1500) || null,
      ]
    );

    const ref = `REQ-${String(r.insertId).padStart(4, '0')}`;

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

    const io = req.app.get('io');
    if (io) {
      io.to('super_admin').emit('lead:new', {
        id: r.insertId,
        full_name: cleanName,
        business_name: cleanBiz,
        mobile_verified: !!mobileVerified,
      });
    }

    res.json({
      ok: true,
      id: r.insertId,
      ref,
      mobile_verified: !!mobileVerified,
      whatsapp_sent: whatsappSent,
      whatsapp_error: whatsappError,
      screen_success_title: sysWa.screen_success_title,
      screen_success_msg: sysWa.screen_success_msg,
    });
  } catch (e) { next(e); }
});

module.exports = router;
