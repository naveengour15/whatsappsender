const crypto = require('crypto');
const pool = require('../db');
const { encrypt, decrypt } = require('./crypto');

let cache = { at: 0, map: null };

async function loadWebhookMap() {
  if (cache.map && Date.now() - cache.at < 5000) return cache.map;
  const [rows] = await pool.query(
    "SELECT k, v FROM platform_settings WHERE k LIKE 'webhook_%' OR k LIKE 'tenant_%_wh_%'"
  );
  const map = Object.fromEntries(rows.map((r) => [r.k, r.v]));
  cache = { at: Date.now(), map };
  return map;
}

function invalidateCache() {
  cache = { at: 0, map: null };
}

function maskSecret(s) {
  const v = String(s || '').trim();
  if (!v) return '';
  if (v.length <= 6) return '••••••';
  return `${v.slice(0, 4)}${'•'.repeat(8)}${v.slice(-4)}`;
}

function safeDecrypt(enc) {
  if (!enc) return '';
  try { return decrypt(enc); } catch { return ''; }
}

async function setSetting(k, v) {
  await pool.query(
    'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
    [k, String(v)]
  );
}

async function delSetting(k) {
  await pool.query('DELETE FROM platform_settings WHERE k=?', [k]);
}

async function getGlobalWebhookConfig(includeSecret = false) {
  const map = await loadWebhookMap();
  const dbSecret = safeDecrypt(map.webhook_app_secret_enc);
  const envSecret = String(process.env.META_APP_SECRET || '').trim();
  const effectiveSecret = dbSecret || (map.webhook_app_secret_disabled === '1' ? '' : envSecret);

  const dbToken = String(map.webhook_verify_token || '').trim();
  const envToken = String(process.env.WEBHOOK_VERIFY_TOKEN || '').trim();
  const effectiveToken = dbToken || envToken || 'fsr-verify-token';

  const out = {
    callback_url: String(map.webhook_callback_url || '').trim(),
    verify_token: effectiveToken,
    signature_check: !!effectiveSecret,
    app_secret_set: !!effectiveSecret,
    app_secret_masked: maskSecret(effectiveSecret),
    app_secret_source: dbSecret ? 'database' : effectiveSecret ? 'env' : 'none',
  };
  if (includeSecret) out.app_secret = effectiveSecret;
  return out;
}

async function updateGlobalWebhookConfig(body = {}) {
  if (body.callback_url !== undefined) {
    const clean = String(body.callback_url || '').trim().slice(0, 300);
    if (clean) await setSetting('webhook_callback_url', clean);
    else await delSetting('webhook_callback_url');
  }
  if (body.verify_token !== undefined) {
    const clean = String(body.verify_token || '').trim().slice(0, 120);
    if (clean) await setSetting('webhook_verify_token', clean);
    else await delSetting('webhook_verify_token');
  }
  if (body.clear_app_secret) {
    await delSetting('webhook_app_secret_enc');
    await setSetting('webhook_app_secret_disabled', '1');
  } else if (body.app_secret !== undefined && String(body.app_secret).trim() !== '') {
    await setSetting('webhook_app_secret_enc', encrypt(String(body.app_secret).trim()));
    await delSetting('webhook_app_secret_disabled');
  }
  invalidateCache();
  return getGlobalWebhookConfig(false);
}

async function getTenantWebhookConfig(tenantId, includeSecret = false) {
  const map = await loadWebhookMap();
  const globalCfg = await getGlobalWebhookConfig(true);
  const pfx = `tenant_${Number(tenantId)}_wh_`;

  const tCallback = String(map[`${pfx}callback_url`] || '').trim();
  const tToken = String(map[`${pfx}verify_token`] || '').trim();
  const tSecret = safeDecrypt(map[`${pfx}app_secret_enc`]);
  const tDisabled = map[`${pfx}app_secret_disabled`] === '1';

  const effectiveToken = tToken || globalCfg.verify_token;
  const effectiveSecret = tSecret || (tDisabled ? '' : globalCfg.app_secret);

  const out = {
    callback_url: tCallback || globalCfg.callback_url || '',
    verify_token: effectiveToken,
    signature_check: !!effectiveSecret,
    app_secret_set: !!effectiveSecret,
    app_secret_masked: maskSecret(effectiveSecret),
    is_custom_token: !!tToken,
    is_custom_secret: !!tSecret,
    app_secret_source: tSecret ? 'workspace' : effectiveSecret ? globalCfg.app_secret_source : 'none',
  };
  if (includeSecret) out.app_secret = effectiveSecret;
  return out;
}

async function updateTenantWebhookConfig(tenantId, body = {}) {
  const pfx = `tenant_${Number(tenantId)}_wh_`;
  if (body.callback_url !== undefined) {
    const clean = String(body.callback_url || '').trim().slice(0, 300);
    if (clean) await setSetting(`${pfx}callback_url`, clean);
    else await delSetting(`${pfx}callback_url`);
  }
  if (body.verify_token !== undefined) {
    const clean = String(body.verify_token || '').trim().slice(0, 120);
    if (clean) await setSetting(`${pfx}verify_token`, clean);
    else await delSetting(`${pfx}verify_token`);
  }
  if (body.clear_app_secret) {
    await delSetting(`${pfx}app_secret_enc`);
    await setSetting(`${pfx}app_secret_disabled`, '1');
  } else if (body.app_secret !== undefined && String(body.app_secret).trim() !== '') {
    await setSetting(`${pfx}app_secret_enc`, encrypt(String(body.app_secret).trim()));
    await delSetting(`${pfx}app_secret_disabled`);
  }
  invalidateCache();
  return getTenantWebhookConfig(tenantId, false);
}

// Verify Meta GET /webhook handshake token against global & tenant tokens
async function verifyHandshakeToken(token, tenantId = null) {
  const got = String(token || '').trim();
  if (!got) return false;
  const map = await loadWebhookMap();
  const globalCfg = await getGlobalWebhookConfig(false);
  if (got === globalCfg.verify_token) return true;
  if (tenantId) {
    const tCfg = await getTenantWebhookConfig(tenantId, false);
    if (got === tCfg.verify_token) return true;
  }
  // Check any tenant-specific custom verify_token on shared /webhook endpoint
  for (const [k, v] of Object.entries(map)) {
    if (k.startsWith('tenant_') && k.endsWith('_wh_verify_token') && String(v || '').trim() === got) {
      return true;
    }
  }
  return false;
}

function splitSecrets(str) {
  return String(str || '').split(',').map((s) => s.trim()).filter(Boolean);
}

// Verify Meta X-Hub-Signature-256 against global & tenant app secrets
async function verifyWebhookSignature(raw, header, tenantId = null) {
  const secrets = new Set();
  const globalCfg = await getGlobalWebhookConfig(true);
  if (tenantId) {
    const tCfg = await getTenantWebhookConfig(tenantId, true);
    splitSecrets(tCfg.app_secret).forEach((s) => secrets.add(s));
  } else {
    splitSecrets(globalCfg.app_secret).forEach((s) => secrets.add(s));
    const map = await loadWebhookMap();
    for (const [k, v] of Object.entries(map)) {
      if (k.startsWith('tenant_') && k.endsWith('_wh_app_secret_enc')) {
        splitSecrets(safeDecrypt(v)).forEach((s) => secrets.add(s));
      }
    }
  }

  if (secrets.size === 0) return true;
  if (!header) return false;

  const got = Buffer.from(String(header));
  for (const s of secrets) {
    const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', s).update(raw).digest('hex'));
    if (expected.length === got.length && crypto.timingSafeEqual(expected, got)) return true;
  }
  return false;
}

module.exports = {
  getGlobalWebhookConfig,
  updateGlobalWebhookConfig,
  getTenantWebhookConfig,
  updateTenantWebhookConfig,
  verifyHandshakeToken,
  verifyWebhookSignature,
};
