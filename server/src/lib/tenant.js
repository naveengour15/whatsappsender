const pool = require('../db');

const CACHE_TTL = 15000;
const cache = new Map();

function invalidateTenantCache(tenantId) {
  if (tenantId) cache.delete(Number(tenantId));
  else cache.clear();
}

async function getTenantWithPlan(tenantId) {
  const id = Number(tenantId);
  if (!id) return null;
  const hit = cache.get(id);
  if (hit && hit.exp > Date.now()) return hit.val;

  const [[row]] = await pool.query(
    `SELECT t.id, t.name, t.slug, t.status, t.expires_at, t.plan_id,
      t.brand_name, t.logo_url, t.brand_color, t.wallet_balance, t.gstin,
      p.name AS plan_name, p.price_monthly,
      COALESCE(t.max_numbers, p.max_numbers, 1) AS max_numbers,
      COALESCE(t.max_agents, p.max_agents, 2) AS max_agents,
      COALESCE(t.max_contacts, p.max_contacts, 2000) AS max_contacts,
      COALESCE(t.monthly_messages, p.monthly_messages, 5000) AS monthly_messages,
      p.features_json
     FROM tenants t
     LEFT JOIN plans p ON p.id = t.plan_id
     WHERE t.id = ?`,
    [id]
  );

  let val = null;
  if (row) {
    let features = { broadcasts: true, excel_upload: true };
    try { if (row.features_json) features = JSON.parse(row.features_json); } catch { /* ignore */ }
    val = {
      id: row.id,
      name: row.name,
      slug: row.slug,
      status: row.status,
      expires_at: row.expires_at,
      plan_id: row.plan_id,
      plan_name: row.plan_name || 'Custom',
      price_monthly: Number(row.price_monthly || 0),
      wallet_balance: Number(row.wallet_balance || 0),
      gstin: row.gstin || '',
      branding: {
        brand_name: row.brand_name || row.name,
        logo_url: row.logo_url || null,
        brand_color: row.brand_color || null,
      },
      limits: {
        max_numbers: Number(row.max_numbers || 1),
        max_agents: Number(row.max_agents || 2),
        max_contacts: Number(row.max_contacts || 2000),
        monthly_messages: Number(row.monthly_messages || 5000),
      },
      features,
    };
  }

  cache.set(id, { val, exp: Date.now() + CACHE_TTL });
  return val;
}

function checkTenantAccess(tenant) {
  if (!tenant) return { ok: false, code: 'TENANT_NOT_FOUND', error: 'Workspace not found.' };
  if (tenant.status === 'inactive') {
    return {
      ok: false,
      code: 'TENANT_INACTIVE',
      error: 'Your account is currently inactive (onboarding payment pending). Please complete your onboarding payment or contact administrator.',
    };
  }
  if (tenant.status === 'suspended') {
    return { ok: false, code: 'TENANT_SUSPENDED', error: 'Your workspace is suspended. Please contact support.' };
  }
  if (tenant.expires_at && new Date(tenant.expires_at).getTime() < Date.now()) {
    return { ok: false, code: 'TENANT_EXPIRED', error: 'Your workspace subscription has expired. Please renew to continue.' };
  }
  return { ok: true };
}

async function assertNumberOwned(tenantId, numberId) {
  const nid = Number(numberId);
  if (!tenantId || !nid) return null;
  const [[row]] = await pool.query('SELECT id, tenant_id FROM wa_numbers WHERE id=? AND tenant_id=?', [nid, tenantId]);
  return row || null;
}

module.exports = { getTenantWithPlan, checkTenantAccess, assertNumberOwned, invalidateTenantCache };
