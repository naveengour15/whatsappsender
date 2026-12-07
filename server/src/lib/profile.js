const fs = require('fs');
const path = require('path');
const pool = require('../db');
const { invalidateTenantCache, getTenantWithPlan } = require('./tenant');

const LOGO_DIR = path.join(__dirname, '..', '..', 'uploads', 'logos');
const KYC_DIR = path.join(__dirname, '..', '..', 'uploads', 'kyc');
if (!fs.existsSync(LOGO_DIR)) fs.mkdirSync(LOGO_DIR, { recursive: true });
if (!fs.existsSync(KYC_DIR)) fs.mkdirSync(KYC_DIR, { recursive: true });

const LOGO_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

const KYC_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

async function getCompanyProfile(tenantId) {
  const [[row]] = await pool.query(
    `SELECT t.id, t.name, t.slug, t.status, t.wallet_balance, t.created_at,
      t.contact_full_name, t.contact_mobile, t.contact_email, t.business_name,
      t.gstin, t.gst_doc_url, t.pan_number, t.pan_doc_url,
      t.business_address, t.website, t.logo_url, t.brand_color,
      (SELECT u.name FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id ASC LIMIT 1) AS owner_name,
      (SELECT u.email FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id ASC LIMIT 1) AS owner_email,
      (SELECT COUNT(*) FROM wa_numbers n WHERE n.tenant_id=t.id) AS numbers_count
     FROM tenants t WHERE t.id=?`,
    [tenantId]
  );
  if (!row) return null;
  return {
    tenant_id: row.id,
    workspace_name: row.name,
    slug: row.slug,
    status: row.status,
    wallet_balance: Number(row.wallet_balance || 0),
    numbers_count: Number(row.numbers_count || 0),
    created_at: row.created_at,
    owner_name: row.owner_name || '',
    owner_email: row.owner_email || '',
    contact_full_name: row.contact_full_name || '',
    contact_mobile: row.contact_mobile || '',
    contact_email: row.contact_email || '',
    business_name: row.business_name || '',
    gstin: row.gstin || '',
    gst_doc_url: row.gst_doc_url || '',
    pan_number: row.pan_number || '',
    pan_doc_url: row.pan_doc_url || '',
    business_address: row.business_address || '',
    website: row.website || '',
    logo_url: row.logo_url || '',
    brand_color: row.brand_color || '',
  };
}

async function updateCompanyProfile(tenantId, body = {}) {
  const cleanStr = (v, max) => (String(v || '').trim().slice(0, max) || null);
  const fields = {
    contact_full_name: body.contact_full_name !== undefined ? cleanStr(body.contact_full_name, 120) : undefined,
    contact_mobile: body.contact_mobile !== undefined ? cleanStr(body.contact_mobile, 30) : undefined,
    contact_email: body.contact_email !== undefined ? cleanStr(body.contact_email, 150) : undefined,
    business_name: body.business_name !== undefined ? cleanStr(body.business_name, 160) : undefined,
    gstin: body.gstin !== undefined ? (String(body.gstin || '').trim().toUpperCase().slice(0, 30) || null) : undefined,
    pan_number: body.pan_number !== undefined ? (String(body.pan_number || '').trim().toUpperCase().slice(0, 20) || null) : undefined,
    business_address: body.business_address !== undefined ? cleanStr(body.business_address, 1000) : undefined,
    website: body.website !== undefined ? cleanStr(body.website, 255) : undefined,
  };

  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined) {
      sets.push(`${k}=?`);
      vals.push(v);
    }
  }
  if (!sets.length) {
    const err = new Error('No profile fields provided.');
    err.status = 400;
    throw err;
  }

  await pool.query(`UPDATE tenants SET ${sets.join(', ')} WHERE id=?`, [...vals, tenantId]);
  invalidateTenantCache(tenantId);
  const [profile, tenant] = await Promise.all([
    getCompanyProfile(tenantId),
    getTenantWithPlan(tenantId),
  ]);
  return { profile, tenant };
}

async function saveProfileDocument(tenantId, kind, file) {
  if (!['gst', 'pan', 'logo'].includes(kind)) {
    const err = new Error('Invalid document type.');
    err.status = 400;
    throw err;
  }
  if (!file) {
    const err = new Error('Please choose a file to upload.');
    err.status = 400;
    throw err;
  }
  const mime = file.mimetype || '';
  const isLogo = kind === 'logo';
  const ext = isLogo ? LOGO_MIME[mime] : KYC_MIME[mime];
  if (!ext) {
    const err = new Error(
      isLogo
        ? 'Logo must be PNG, JPG, WEBP, or SVG (max 2 MB).'
        : 'Document must be JPG, PNG, WEBP, or PDF (max 5 MB).'
    );
    err.status = 400;
    throw err;
  }
  if (isLogo && file.size > 2 * 1024 * 1024) {
    const err = new Error('Logo must be under 2 MB.');
    err.status = 400;
    throw err;
  }

  const dir = isLogo ? LOGO_DIR : KYC_DIR;
  const sub = isLogo ? 'logos' : 'kyc';
  const filename = `tenant_${tenantId}_${kind}_${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(dir, filename), file.buffer);
  const url = `/uploads/${sub}/${filename}`;
  const col = isLogo ? 'logo_url' : kind === 'gst' ? 'gst_doc_url' : 'pan_doc_url';

  await pool.query(`UPDATE tenants SET ${col}=? WHERE id=?`, [url, tenantId]);
  invalidateTenantCache(tenantId);
  const [profile, tenant] = await Promise.all([
    getCompanyProfile(tenantId),
    getTenantWithPlan(tenantId),
  ]);
  return { url, profile, tenant };
}

async function deleteProfileDocument(tenantId, kind) {
  if (!['gst', 'pan', 'logo'].includes(kind)) {
    const err = new Error('Invalid document type.');
    err.status = 400;
    throw err;
  }
  const col = kind === 'logo' ? 'logo_url' : kind === 'gst' ? 'gst_doc_url' : 'pan_doc_url';
  await pool.query(`UPDATE tenants SET ${col}=NULL WHERE id=?`, [tenantId]);
  invalidateTenantCache(tenantId);
  const [profile, tenant] = await Promise.all([
    getCompanyProfile(tenantId),
    getTenantWithPlan(tenantId),
  ]);
  return { profile, tenant };
}

module.exports = {
  getCompanyProfile,
  updateCompanyProfile,
  saveProfileDocument,
  deleteProfileDocument,
};
