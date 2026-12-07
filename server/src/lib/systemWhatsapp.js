const pool = require('../db');
const { encrypt, decrypt } = require('./crypto');
const wa = require('./whatsapp');

const GRAPH_BASE = () => `https://graph.facebook.com/${process.env.GRAPH_VERSION || 'v21.0'}`;

async function loadMap() {
  const [rows] = await pool.query("SELECT k, v FROM platform_settings WHERE k LIKE 'sys_wa_%' OR k='company_name'");
  return Object.fromEntries(rows.map((r) => [r.k, r.v]));
}

function maskToken(t) {
  const v = String(t || '');
  if (!v) return '';
  if (v.length <= 8) return '••••••••';
  return `${v.slice(0, 6)}${'•'.repeat(10)}${v.slice(-4)}`;
}

async function getSystemWaConfig(includeSecret = false) {
  const map = await loadMap();
  let token = '';
  if (map.sys_wa_access_token_enc) {
    try { token = decrypt(map.sys_wa_access_token_enc); } catch { token = ''; }
  }
  const phone_number_id = String(map.sys_wa_phone_number_id || '').trim();
  const waba_id = String(map.sys_wa_waba_id || '').trim();
  const display_phone = String(map.sys_wa_display_phone || '').trim();
  const verified_name = String(map.sys_wa_verified_name || '').trim();
  const toggleOn = map.sys_wa_enabled === undefined ? true : map.sys_wa_enabled === '1' || map.sys_wa_enabled === 'true';
  const configured = !!(phone_number_id && token);

  let successVars = ['name', 'business', 'ref'];
  try {
    if (map.sys_wa_success_vars_json) {
      const parsed = JSON.parse(map.sys_wa_success_vars_json);
      if (Array.isArray(parsed)) successVars = parsed;
    }
  } catch { /* ignore */ }

  let verifiedVars = ['phone'];
  try {
    if (map.sys_wa_verified_vars_json) {
      const parsed = JSON.parse(map.sys_wa_verified_vars_json);
      if (Array.isArray(parsed)) verifiedVars = parsed;
    }
  } catch { /* ignore */ }

  const out = {
    company_name: map.company_name || 'FSR WhatsApp Sender',
    enabled: configured && toggleOn,
    toggle_on: toggleOn,
    configured,
    phone_number_id,
    waba_id,
    display_phone,
    verified_name,
    token_set: !!token,
    token_masked: maskToken(token),
    // Step 1: OTP Template config (auto-handled by backend; defaults to `otp` · `en_US`)
    otp_template: String(map.sys_wa_otp_template || 'otp').trim(),
    otp_language: String(map.sys_wa_otp_language || 'en_US').trim(),
    otp_purpose: String(map.sys_wa_otp_purpose || 'Onboarding').trim(),
    otp_has_button: map.sys_wa_otp_has_button === undefined ? false : map.sys_wa_otp_has_button !== '0',
    // Step 1b: Optional WhatsApp message right after OTP Verified
    verified_send_enabled: map.sys_wa_verified_send_enabled === '1',
    verified_mode: map.sys_wa_verified_mode === 'template' ? 'template' : 'text',
    verified_template: String(map.sys_wa_verified_template || '').trim(),
    verified_language: String(map.sys_wa_verified_language || 'en_US').trim(),
    verified_vars: verifiedVars,
    verified_text: map.sys_wa_verified_text || 'Your WhatsApp number has been verified successfully! Please complete your business & personal details to finish onboarding.',
    // Step 4: WhatsApp Success Message after full form submit
    success_send_enabled: map.sys_wa_success_send_enabled === undefined ? true : map.sys_wa_success_send_enabled !== '0',
    success_mode: map.sys_wa_success_mode === 'template' ? 'template' : 'text',
    success_template: String(map.sys_wa_success_template || '').trim(),
    success_language: String(map.sys_wa_success_language || 'en_US').trim(),
    success_vars: successVars,
    success_text: map.sys_wa_success_text || 'Hello {{name}}! Thank you for submitting your onboarding request for {{business}} (Ref: {{ref}}). Our team will contact you shortly on WhatsApp to activate your panel.',
    // On-screen confirmation message
    screen_success_title: map.sys_wa_screen_success_title || 'Onboarding Request Submitted!',
    screen_success_msg: map.sys_wa_screen_success_msg || 'Your WhatsApp number is verified and our team has received your business details. We will reach out shortly to activate your Official WhatsApp Business panel.',
  };

  if (includeSecret) out.token = token;
  return out;
}

async function setSetting(k, v) {
  await pool.query(
    'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
    [k, String(v)]
  );
}

async function updateSystemWaConfig(body = {}) {
  const stringMap = {
    phone_number_id: 'sys_wa_phone_number_id',
    waba_id: 'sys_wa_waba_id',
    display_phone: 'sys_wa_display_phone',
    verified_name: 'sys_wa_verified_name',
    otp_template: 'sys_wa_otp_template',
    otp_language: 'sys_wa_otp_language',
    otp_purpose: 'sys_wa_otp_purpose',
    verified_mode: 'sys_wa_verified_mode',
    verified_template: 'sys_wa_verified_template',
    verified_language: 'sys_wa_verified_language',
    verified_text: 'sys_wa_verified_text',
    success_mode: 'sys_wa_success_mode',
    success_template: 'sys_wa_success_template',
    success_language: 'sys_wa_success_language',
    success_text: 'sys_wa_success_text',
    screen_success_title: 'sys_wa_screen_success_title',
    screen_success_msg: 'sys_wa_screen_success_msg',
  };
  for (const [prop, dbKey] of Object.entries(stringMap)) {
    if (body[prop] !== undefined) {
      await setSetting(dbKey, String(body[prop] ?? '').trim());
    }
  }

  const boolMap = {
    enabled: 'sys_wa_enabled',
    toggle_on: 'sys_wa_enabled',
    otp_has_button: 'sys_wa_otp_has_button',
    verified_send_enabled: 'sys_wa_verified_send_enabled',
    success_send_enabled: 'sys_wa_success_send_enabled',
  };
  for (const [prop, dbKey] of Object.entries(boolMap)) {
    if (body[prop] !== undefined) {
      const on = !(body[prop] === false || body[prop] === '0' || body[prop] === 'false');
      await setSetting(dbKey, on ? '1' : '0');
    }
  }

  if (Array.isArray(body.success_vars)) {
    await setSetting('sys_wa_success_vars_json', JSON.stringify(body.success_vars));
  }
  if (Array.isArray(body.verified_vars)) {
    await setSetting('sys_wa_verified_vars_json', JSON.stringify(body.verified_vars));
  }
  if (body.access_token !== undefined && String(body.access_token).trim() !== '') {
    await setSetting('sys_wa_access_token_enc', encrypt(String(body.access_token).trim()));
  }
  otpMetaCache.clear();
  return getSystemWaConfig(false);
}

async function rawSend(token, pnid, payload) {
  const r = await fetch(`${GRAPH_BASE()}/${pnid}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(data?.error?.error_user_msg || data?.error?.message || `Meta error ${r.status}`);
  }
  return data;
}

async function testSystemWaConnection(override = {}) {
  const cfg = await getSystemWaConfig(true);
  const pnid = String(override.phone_number_id || '').trim() || cfg.phone_number_id;
  const token = String(override.access_token || '').trim() || cfg.token;
  if (!pnid || !token) throw new Error('Enter Phone Number ID and Permanent Access Token first.');
  const info = await wa.getNumberInfo(token, pnid);
  if (info?.display_phone_number) await setSetting('sys_wa_display_phone', info.display_phone_number);
  if (info?.verified_name) await setSetting('sys_wa_verified_name', info.verified_name);
  return {
    ok: true,
    display_phone: info.display_phone_number || '',
    verified_name: info.verified_name || '',
    quality_rating: info.quality_rating || '',
  };
}

async function fetchSystemTemplates(override = {}) {
  const cfg = await getSystemWaConfig(true);
  const waba = String(override.waba_id || '').trim() || cfg.waba_id;
  const token = String(override.access_token || '').trim() || cfg.token;
  if (!waba || !token) throw new Error('Enter WABA ID and Permanent Access Token first.');
  const list = await wa.listTemplates({ token, waba_id: waba });
  return list
    .filter((t) => t.status === 'APPROVED')
    .map((t) => {
      const comps = t.components || [];
      const body = comps.find((c) => c.type === 'BODY');
      const btns = comps.find((c) => c.type === 'BUTTONS');
      const hasOtpBtn = (btns?.buttons || []).some((b) => b.type === 'OTP' || b.type === 'COPY_CODE' || b.otp_type === 'COPY_CODE');
      const idx = [...String(body?.text || '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
      return {
        name: t.name,
        language: t.language,
        category: t.category,
        body_text: body?.text || '',
        var_count: idx.length ? Math.max(...idx) : (t.category === 'AUTHENTICATION' ? 1 : 0),
        has_otp_button: hasOtpBtn,
      };
    });
}

const otpMetaCache = new Map();

async function detectOtpTemplateShape(cfg, tplName, lang) {
  if (!cfg.waba_id || !cfg.token) return null;
  const key = `${cfg.waba_id}:${tplName}:${lang}`;
  const cached = otpMetaCache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.meta;
  try {
    const list = await fetchSystemTemplates({ waba_id: cfg.waba_id, access_token: cfg.token });
    const found = list.find((t) => t.name === tplName && t.language === lang)
      || list.find((t) => t.name === tplName);
    if (found) {
      const meta = { var_count: Number(found.var_count || 1), has_otp_button: !!found.has_otp_button };
      otpMetaCache.set(key, { at: Date.now(), meta });
      return meta;
    }
  } catch { /* fallback to smart candidates */ }
  return null;
}

// Send dynamic 6-digit OTP using Super Admin's System WhatsApp number & `otp` template
// Automatically inspects Meta template params (e.g. {{1}}=OTP, {{2}}=Onboarding/Login) + smart #132000 fallback
async function sendSystemOtp(phone, code, purposeOverride) {
  const cfg = await getSystemWaConfig(true);
  if (!cfg.configured || !cfg.token || !cfg.phone_number_id) {
    throw new Error('System WhatsApp number is not configured yet in Super Admin.');
  }
  const tplName = cfg.otp_template || 'otp';
  const lang = cfg.otp_language || 'en_US';
  const strCode = String(code);
  const purpose = String(purposeOverride || cfg.otp_purpose || 'Onboarding').trim() || 'Onboarding';

  const detected = await detectOtpTemplateShape(cfg, tplName, lang);

  const buildPayload = (varCount, withBtn) => {
    const bodyValues = [strCode];
    if (varCount >= 2) bodyValues.push(purpose);
    if (varCount >= 3) bodyValues.push(cfg.company_name || 'FSR WhatsApp Sender');
    const components = [
      { type: 'body', parameters: bodyValues.map((v) => ({ type: 'text', text: String(v) })) },
    ];
    if (withBtn) {
      components.push({
        type: 'button',
        sub_type: 'url',
        index: '0',
        parameters: [{ type: 'text', text: strCode }],
      });
    }
    return {
      to: phone,
      type: 'template',
      template: { name: tplName, language: { code: lang }, components },
    };
  };

  // Build ordered unique candidate shapes (detected Meta shape first, then 2-var & 1-var fallbacks)
  const rawCandidates = [
    ...(detected ? [[detected.var_count || 2, detected.has_otp_button]] : []),
    [2, false],
    [2, true],
    [1, true],
    [1, false],
  ];
  const seen = new Set();
  const candidates = rawCandidates.filter(([vc, wb]) => {
    const k = `${vc}:${wb ? 1 : 0}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    const [vc, wb] = candidates[i];
    try {
      const res = await rawSend(cfg.token, cfg.phone_number_id, buildPayload(vc, wb));
      // Remember the working shape so subsequent OTPs succeed on the very 1st call!
      if (cfg.waba_id) {
        otpMetaCache.set(`${cfg.waba_id}:${tplName}:${lang}`, {
          at: Date.now(),
          meta: { var_count: vc, has_otp_button: wb },
        });
      }
      return res;
    } catch (err) {
      lastErr = err;
      const msg = String(err.message || '').toLowerCase();
      const isParamMismatch = msg.includes('132000') || msg.includes('parameter') || msg.includes('component') || msg.includes('button');
      if (!isParamMismatch) throw err;
    }
  }
  throw lastErr || new Error('Could not send WhatsApp OTP.');
}

function interpolateText(tpl, ctx = {}) {
  return String(tpl || '')
    .replace(/\{\{\s*name\s*\}\}/gi, ctx.name || 'there')
    .replace(/\{\{\s*business\s*\}\}/gi, ctx.business || 'your business')
    .replace(/\{\{\s*ref\s*\}\}/gi, ctx.ref || '')
    .replace(/\{\{\s*phone\s*\}\}/gi, ctx.phone || '');
}

function resolveVars(varKeys, ctx = {}) {
  return (Array.isArray(varKeys) ? varKeys : []).map((k) => {
    const clean = String(k || '').trim();
    if (clean === 'name') return ctx.name || 'Customer';
    if (clean === 'business') return ctx.business || 'Business';
    if (clean === 'ref') return ctx.ref || 'REQ';
    if (clean === 'phone') return ctx.phone || '';
    if (clean === 'email') return ctx.email || '';
    return clean || '-';
  });
}

function normalizePhone(rawPhone, countryCode = '91') {
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  const cc = String(countryCode || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10 && cc) return `${cc}${digits}`;
  if (cc && !digits.startsWith(cc) && digits.length <= 10) return `${cc}${digits}`;
  return digits;
}

async function sendConfiguredMessage(cfg, { mode, template, language, vars, text }, phone, ctx) {
  if (!cfg.configured || !cfg.token || !cfg.phone_number_id) return { skipped: true };
  if (mode === 'template' && template) {
    const params = resolveVars(vars, ctx);
    const components = params.length
      ? [{ type: 'body', parameters: params.map((p) => ({ type: 'text', text: String(p) })) }]
      : [];
    const payload = {
      to: phone,
      type: 'template',
      template: { name: template, language: { code: language || 'en_US' }, ...(components.length ? { components } : {}) },
    };
    await rawSend(cfg.token, cfg.phone_number_id, payload);
    return { sent: true, mode: 'template' };
  }
  const rendered = interpolateText(text, ctx).trim();
  if (!rendered) return { skipped: true };
  await rawSend(cfg.token, cfg.phone_number_id, {
    to: phone,
    type: 'text',
    text: { body: rendered, preview_url: true },
  });
  return { sent: true, mode: 'text' };
}

async function sendSystemVerifiedNotice(phone, opts = {}) {
  const cfg = await getSystemWaConfig(true);
  if (!opts.force && (!cfg.enabled || !cfg.verified_send_enabled)) return { skipped: true };
  return sendConfiguredMessage(
    cfg,
    {
      mode: cfg.verified_mode,
      template: cfg.verified_template,
      language: cfg.verified_language,
      vars: cfg.verified_vars,
      text: cfg.verified_text,
    },
    phone,
    { phone: `+${phone}` }
  );
}

async function sendSystemOnboardingSuccess(phone, ctx, opts = {}) {
  const cfg = await getSystemWaConfig(true);
  if (!opts.force && (!cfg.enabled || !cfg.success_send_enabled)) return { skipped: true };
  return sendConfiguredMessage(
    cfg,
    {
      mode: cfg.success_mode,
      template: cfg.success_template,
      language: cfg.success_language,
      vars: cfg.success_vars,
      text: cfg.success_text,
    },
    phone,
    { ...ctx, phone: `+${phone}` }
  );
}

module.exports = {
  normalizePhone,
  getSystemWaConfig,
  updateSystemWaConfig,
  testSystemWaConnection,
  fetchSystemTemplates,
  sendSystemOtp,
  sendSystemVerifiedNotice,
  sendSystemOnboardingSuccess,
};
