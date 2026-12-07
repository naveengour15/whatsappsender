const pool = require('../db');
const { invalidateTenantCache } = require('./tenant');

const SETTINGS_TTL = 15000;
let settingsCache = null;

function invalidateSettingsCache() {
  settingsCache = null;
}

const DEFAULT_RECHARGE_AMOUNTS = [500, 1000, 2500, 5000, 10000];

function parseRechargeAmounts(raw) {
  const parts = Array.isArray(raw)
    ? raw
    : String(raw || '').split(/[\s,]+/);
  const nums = [...new Set(
    parts
      .map((x) => Math.round(Number(x)))
      .filter((n) => Number.isFinite(n) && n >= 10 && n <= 500000)
  )].sort((a, b) => a - b);
  return nums.length ? nums : DEFAULT_RECHARGE_AMOUNTS;
}

async function loadSettingsMap() {
  const [rows] = await pool.query('SELECT k, v FROM platform_settings');
  return Object.fromEntries(rows.map((r) => [r.k, r.v]));
}

function maskSecret(s) {
  const v = String(s || '');
  if (!v) return '';
  if (v.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, v.length - 4))}${v.slice(-4)}`;
}

async function getRazorpayConfig() {
  const map = await loadSettingsMap();
  const dbKeyId = String(map.razorpay_key_id || '').trim();
  const dbSecret = String(map.razorpay_key_secret || '').trim();
  const dbWhSecret = String(map.razorpay_webhook_secret || '').trim();
  const envKeyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const envSecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  const envWhSecret = String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  const key_id = dbKeyId || envKeyId;
  const key_secret = dbSecret || envSecret;
  const webhook_secret = dbWhSecret || envWhSecret;
  const source = (dbKeyId || dbSecret) ? 'db' : (envKeyId && envSecret ? 'env' : 'none');
  const toggleOn = map.razorpay_enabled === undefined ? true : map.razorpay_enabled !== '0' && map.razorpay_enabled !== 'false';
  const configured = !!(key_id && key_secret);
  const mode = key_id.startsWith('rzp_live_') ? 'live' : key_id.startsWith('rzp_test_') ? 'test' : (key_id ? 'custom' : 'none');

  return {
    enabled: configured && toggleOn,
    toggle_on: toggleOn,
    configured,
    mode,
    source,
    key_id,
    key_secret,
    webhook_secret,
  };
}

async function getPlatformSettings() {
  if (settingsCache && settingsCache.exp > Date.now()) return settingsCache.val;
  const map = await loadSettingsMap();
  const rzp = await getRazorpayConfig();
  const mkText = Number(map.default_rate_marketing ?? 0.95);
  const metaMkText = Number(map.meta_rate_marketing ?? 0.78);
  const obToggle = map.onboarding_fee_enabled === undefined
    ? true
    : map.onboarding_fee_enabled !== '0' && map.onboarding_fee_enabled !== 'false';
  const obTotal = Math.max(0, Number(map.onboarding_total_amount ?? 12000));
  const obSetup = Math.min(obTotal, Math.max(0, Number(map.onboarding_setup_fee ?? 3500)));
  const obWalletCredit = Number(Math.max(0, obTotal - obSetup).toFixed(2));
  const val = {
    company_name: map.company_name || 'FSR WhatsApp Sender',
    company_gstin: map.company_gstin || '',
    gst_percent: Number(map.gst_percent ?? 18),
    recharge_amounts: parseRechargeAmounts(map.recharge_amounts),
    onboarding: {
      enabled: obToggle && obTotal > 0,
      toggle_on: obToggle,
      total_amount: obTotal,
      setup_fee: obSetup,
      wallet_credit: obWalletCredit,
    },
    rates: {
      MARKETING: mkText,
      MARKETING_TEXT: mkText,
      MARKETING_IMAGE: Number(map.default_rate_marketing_image ?? mkText),
      MARKETING_VIDEO: Number(map.default_rate_marketing_video ?? mkText),
      MARKETING_DOCUMENT: Number(map.default_rate_marketing_document ?? mkText),
      UTILITY: Number(map.default_rate_utility ?? 0.20),
      AUTHENTICATION: Number(map.default_rate_authentication ?? 0.20),
      SERVICE: Number(map.default_rate_service ?? 0.00),
    },
    meta_rates: {
      MARKETING: metaMkText,
      MARKETING_TEXT: metaMkText,
      MARKETING_IMAGE: Number(map.meta_rate_marketing_image ?? metaMkText),
      MARKETING_VIDEO: Number(map.meta_rate_marketing_video ?? metaMkText),
      MARKETING_DOCUMENT: Number(map.meta_rate_marketing_document ?? metaMkText),
      UTILITY: Number(map.meta_rate_utility ?? 0.12),
      AUTHENTICATION: Number(map.meta_rate_authentication ?? 0.12),
      SERVICE: Number(map.meta_rate_service ?? 0.00),
    },
    razorpay: {
      enabled: rzp.enabled,
      toggle_on: rzp.toggle_on,
      configured: rzp.configured,
      mode: rzp.mode,
      source: rzp.source,
      key_id: rzp.key_id,
      secret_set: !!rzp.key_secret,
      secret_masked: maskSecret(rzp.key_secret),
      webhook_secret_set: !!rzp.webhook_secret,
      webhook_secret_masked: maskSecret(rzp.webhook_secret),
    },
  };
  settingsCache = { val, exp: Date.now() + SETTINGS_TTL };
  return val;
}

async function updatePlatformSettings(patch = {}) {
  const allowed = [
    'company_name',
    'company_gstin',
    'gst_percent',
    'default_rate_marketing',
    'default_rate_marketing_image',
    'default_rate_marketing_video',
    'default_rate_marketing_document',
    'default_rate_utility',
    'default_rate_authentication',
    'default_rate_service',
    'meta_rate_marketing',
    'meta_rate_marketing_image',
    'meta_rate_marketing_video',
    'meta_rate_marketing_document',
    'meta_rate_utility',
    'meta_rate_authentication',
    'meta_rate_service',
    'razorpay_key_id',
  ];
  for (const k of allowed) {
    if (patch[k] !== undefined) {
      await pool.query(
        'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
        [k, String(patch[k]).trim()]
      );
    }
  }
  if (patch.recharge_amounts !== undefined) {
    const parsed = parseRechargeAmounts(patch.recharge_amounts);
    if (!parsed.length) throw new Error('At least one valid recharge pack amount (₹10 - ₹5,00,000) is required.');
    await pool.query(
      'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
      ['recharge_amounts', parsed.join(',')]
    );
  }
  if (patch.razorpay_enabled !== undefined) {
    const flag = patch.razorpay_enabled === false || patch.razorpay_enabled === '0' || patch.razorpay_enabled === 'false' ? '0' : '1';
    await pool.query(
      'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
      ['razorpay_enabled', flag]
    );
  }
  if (patch.onboarding_fee_enabled !== undefined) {
    const flag = patch.onboarding_fee_enabled === false || patch.onboarding_fee_enabled === '0' || patch.onboarding_fee_enabled === 'false' ? '0' : '1';
    await pool.query(
      'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
      ['onboarding_fee_enabled', flag]
    );
  }
  if (patch.onboarding_total_amount !== undefined || patch.onboarding_setup_fee !== undefined) {
    const cur = await loadSettingsMap();
    const nextTotal = patch.onboarding_total_amount !== undefined
      ? Math.max(0, Number(patch.onboarding_total_amount) || 0)
      : Math.max(0, Number(cur.onboarding_total_amount ?? 12000));
    const nextSetup = patch.onboarding_setup_fee !== undefined
      ? Math.max(0, Number(patch.onboarding_setup_fee) || 0)
      : Math.max(0, Number(cur.onboarding_setup_fee ?? 3500));
    if (nextSetup > nextTotal) {
      throw new Error('WhatsApp Setup Charge cannot be greater than Total Onboarding Amount.');
    }
    await pool.query(
      'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
      ['onboarding_total_amount', String(nextTotal)]
    );
    await pool.query(
      'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
      ['onboarding_setup_fee', String(nextSetup)]
    );
  }
  if (patch.clear_razorpay_secret) {
    await pool.query('DELETE FROM platform_settings WHERE k=?', ['razorpay_key_secret']);
  } else if (patch.razorpay_key_secret !== undefined && String(patch.razorpay_key_secret).trim() !== '') {
    await pool.query(
      'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
      ['razorpay_key_secret', String(patch.razorpay_key_secret).trim()]
    );
  }
  if (patch.clear_razorpay_webhook_secret) {
    await pool.query('DELETE FROM platform_settings WHERE k=?', ['razorpay_webhook_secret']);
  } else if (patch.razorpay_webhook_secret !== undefined && String(patch.razorpay_webhook_secret).trim() !== '') {
    await pool.query(
      'INSERT INTO platform_settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v=VALUES(v)',
      ['razorpay_webhook_secret', String(patch.razorpay_webhook_secret).trim()]
    );
  }
  invalidateSettingsCache();
  invalidateTenantCache();
  return getPlatformSettings();
}

const VALID_RATE_KEYS = new Set([
  'MARKETING_TEXT',
  'MARKETING_IMAGE',
  'MARKETING_VIDEO',
  'MARKETING_DOCUMENT',
  'UTILITY',
  'AUTHENTICATION',
  'SERVICE',
]);

function normalizeCategory(cat, headerFormat = null) {
  const c = String(cat || '').toUpperCase().trim();
  if (VALID_RATE_KEYS.has(c)) return c;
  if (c === 'MARKETING') {
    const fmt = String(headerFormat || '').toUpperCase().trim();
    if (fmt === 'IMAGE') return 'MARKETING_IMAGE';
    if (fmt === 'VIDEO') return 'MARKETING_VIDEO';
    if (fmt === 'DOCUMENT') return 'MARKETING_DOCUMENT';
    return 'MARKETING_TEXT';
  }
  return 'MARKETING_TEXT';
}

async function getTenantRates(tenantId) {
  const sys = await getPlatformSettings();
  const [[row]] = await pool.query(
    `SELECT
      t.wallet_balance, t.gstin,
      COALESCE(t.rate_marketing, ?) AS rate_marketing,
      COALESCE(t.rate_marketing_image, ?) AS rate_marketing_image,
      COALESCE(t.rate_marketing_video, ?) AS rate_marketing_video,
      COALESCE(t.rate_marketing_document, ?) AS rate_marketing_document,
      COALESCE(t.rate_utility, ?) AS rate_utility,
      COALESCE(t.rate_authentication, ?) AS rate_authentication,
      COALESCE(t.rate_service, ?) AS rate_service
     FROM tenants t
     WHERE t.id = ?`,
    [
      sys.rates.MARKETING_TEXT,
      sys.rates.MARKETING_IMAGE,
      sys.rates.MARKETING_VIDEO,
      sys.rates.MARKETING_DOCUMENT,
      sys.rates.UTILITY,
      sys.rates.AUTHENTICATION,
      sys.rates.SERVICE,
      tenantId,
    ]
  );
  if (!row) return { wallet_balance: 0, gstin: '', rates: sys.rates };
  const mkText = Number(row.rate_marketing || 0);
  return {
    wallet_balance: Number(row.wallet_balance || 0),
    gstin: row.gstin || '',
    rates: {
      MARKETING: mkText,
      MARKETING_TEXT: mkText,
      MARKETING_IMAGE: Number(row.rate_marketing_image || 0),
      MARKETING_VIDEO: Number(row.rate_marketing_video || 0),
      MARKETING_DOCUMENT: Number(row.rate_marketing_document || 0),
      UTILITY: Number(row.rate_utility || 0),
      AUTHENTICATION: Number(row.rate_authentication || 0),
      SERVICE: Number(row.rate_service || 0),
    },
  };
}

async function getRateForCategory(tenantId, category, headerFormat = null) {
  const rateKey = normalizeCategory(category, headerFormat);
  const [sys, { rates }] = await Promise.all([
    getPlatformSettings(),
    getTenantRates(tenantId),
  ]);
  const clientRate = Number((rates[rateKey] ?? 0).toFixed(4));
  const metaCost = Number((sys.meta_rates?.[rateKey] ?? 0).toFixed(4));
  const profit = Number((clientRate - metaCost).toFixed(4));
  return { category: rateKey, rate: clientRate, metaCost, profit };
}

async function getWalletBalance(tenantId) {
  const [[row]] = await pool.query('SELECT wallet_balance FROM tenants WHERE id=?', [tenantId]);
  return Number(row?.wallet_balance || 0);
}

// Atomic debit: prevents negative balance and race conditions
async function debitWallet(tenantId, { amount, category = null, refType = null, refId = null, note = null, io = null }) {
  const amt = Number(Number(amount || 0).toFixed(2));
  if (amt <= 0) {
    const bal = await getWalletBalance(tenantId);
    return { ok: true, charged: 0, balance: bal };
  }

  const [r] = await pool.query(
    `UPDATE tenants SET wallet_balance = ROUND(wallet_balance - ?, 2) WHERE id=? AND wallet_balance >= ?`,
    [amt, tenantId, amt]
  );

  if (!r.affectedRows) {
    const bal = await getWalletBalance(tenantId);
    return {
      ok: false,
      code: 'INSUFFICIENT_BALANCE',
      balance: bal,
      required: amt,
      error: `Insufficient wallet balance (Available: ₹${bal.toFixed(2)}, Required: ₹${amt.toFixed(2)}). Please recharge your wallet.`,
    };
  }

  const balance = await getWalletBalance(tenantId);
  await pool.query(
    `INSERT INTO wallet_transactions (tenant_id, type, category, amount, balance_after, ref_type, ref_id, note)
     VALUES (?,?,?,?,?,?,?,?)`,
    [tenantId, 'debit', category, amt, balance, refType, refId ? String(refId).slice(0, 190) : null, note ? String(note).slice(0, 250) : null]
  );

  if (io) io.to(`tenant:${tenantId}`).emit('wallet:update', { wallet_balance: balance });
  return { ok: true, charged: amt, balance };
}

// Atomic credit / refund / manual adjustment
async function creditWallet(tenantId, { amount, type = 'credit', category = 'RECHARGE', refType = null, refId = null, note = null, io = null }) {
  const amt = Number(Number(amount || 0).toFixed(2));
  if (amt <= 0) {
    const bal = await getWalletBalance(tenantId);
    return { ok: true, credited: 0, balance: bal };
  }

  await pool.query(
    `UPDATE tenants SET wallet_balance = ROUND(wallet_balance + ?, 2) WHERE id=?`,
    [amt, tenantId]
  );
  const balance = await getWalletBalance(tenantId);
  const txType = ['credit', 'refund', 'adjust'].includes(type) ? type : 'credit';

  await pool.query(
    `INSERT INTO wallet_transactions (tenant_id, type, category, amount, balance_after, ref_type, ref_id, note)
     VALUES (?,?,?,?,?,?,?,?)`,
    [tenantId, txType, category, amt, balance, refType, refId ? String(refId).slice(0, 190) : null, note ? String(note).slice(0, 250) : null]
  );

  if (io) io.to(`tenant:${tenantId}`).emit('wallet:update', { wallet_balance: balance });
  return { ok: true, credited: amt, balance };
}

// Auto-refund when Meta webhook reports status='failed' (e.g., 131049, 131026).
// Atomic cost_refunded=0 -> 1 guard makes double-refunds impossible!
async function refundFailedWamid(tenantId, wamid, reason = '', io = null) {
  if (!wamid) return { refunded: false, amount: 0 };

  // 1. Try refunding via messages row first
  const [[msg]] = await pool.query(
    `SELECT id, category, cost_charged, cost_refunded FROM messages WHERE wamid=? AND tenant_id=? LIMIT 1`,
    [wamid, tenantId]
  );

  let refundAmt = 0;
  let refundCat = null;

  if (msg && Number(msg.cost_charged) > 0 && !msg.cost_refunded) {
    const [upd] = await pool.query(
      `UPDATE messages SET cost_refunded=1 WHERE id=? AND cost_refunded=0`,
      [msg.id]
    );
    if (upd.affectedRows === 1) {
      refundAmt = Number(msg.cost_charged);
      refundCat = msg.category || 'MARKETING';
      await pool.query(`UPDATE broadcast_recipients SET cost_refunded=1 WHERE wamid=?`, [wamid]);
    }
  } else if (!msg) {
    // Fallback: if broadcast_recipients had a charge without a messages row
    const [[br]] = await pool.query(
      `SELECT br.id, br.cost_charged, br.cost_refunded, b.category
       FROM broadcast_recipients br
       JOIN broadcasts b ON b.id = br.broadcast_id
       WHERE br.wamid=? AND b.tenant_id=? LIMIT 1`,
      [wamid, tenantId]
    );
    if (br && Number(br.cost_charged) > 0 && !br.cost_refunded) {
      const [upd] = await pool.query(
        `UPDATE broadcast_recipients SET cost_refunded=1 WHERE id=? AND cost_refunded=0`,
        [br.id]
      );
      if (upd.affectedRows === 1) {
        refundAmt = Number(br.cost_charged);
        refundCat = br.category || 'MARKETING';
      }
    }
  }

  if (refundAmt > 0) {
    const shortReason = String(reason || 'Delivery failed').slice(0, 140);
    await creditWallet(tenantId, {
      amount: refundAmt,
      type: 'refund',
      category: refundCat,
      refType: 'message',
      refId: wamid,
      note: `Auto-refund (${refundCat}): ${shortReason}`,
      io,
    });
    return { refunded: true, amount: refundAmt };
  }
  return { refunded: false, amount: 0 };
}

function calcGst(baseAmount, gstPercent) {
  const base = Number(Number(baseAmount || 0).toFixed(2));
  const pct = Math.max(0, Math.min(50, Number(gstPercent || 0)));
  const gst = Number(((base * pct) / 100).toFixed(2));
  const total = Number((base + gst).toFixed(2));
  return { base_amount: base, gst_percent: pct, gst_amount: gst, total_amount: total };
}

module.exports = {
  getPlatformSettings,
  updatePlatformSettings,
  getRazorpayConfig,
  invalidateSettingsCache,
  normalizeCategory,
  getTenantRates,
  getRateForCategory,
  getWalletBalance,
  debitWallet,
  creditWallet,
  refundFailedWamid,
  calcGst,
};
