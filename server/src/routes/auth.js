const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db');
const { sign, requireAuth, requireTenant } = require('../lib/auth');
const { getTenantWithPlan, checkTenantAccess } = require('../lib/tenant');
const { getTenantRates } = require('../lib/wallet');

const router = express.Router();

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const [[u]] = await pool.query('SELECT * FROM users WHERE email=?', [String(email || '').toLowerCase().trim()]);
    if (!u || !(await bcrypt.compare(String(password || ''), u.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    let tenant = null;
    if (u.role !== 'super_admin') {
      tenant = await getTenantWithPlan(u.tenant_id);
      const access = checkTenantAccess(tenant);
      if (!access.ok) return res.status(403).json({ code: access.code, error: access.error });
      const w = await getTenantRates(u.tenant_id);
      tenant = { ...tenant, wallet_balance: w.wallet_balance, gstin: w.gstin, rates: w.rates };
    }

    res.json({
      token: sign(u),
      user: {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        tenant_id: u.tenant_id || null,
        tenant,
      },
    });
  } catch (e) { next(e); }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const [[u]] = await pool.query('SELECT id, tenant_id, name, email, role FROM users WHERE id=?', [req.user.id]);
    if (!u) return res.status(401).json({ error: 'User not found.' });

    const effectiveTenantId = req.user.tenant_id || u.tenant_id || null;
    let tenant = null;
    if (effectiveTenantId) {
      tenant = await getTenantWithPlan(effectiveTenantId);
      if (u.role !== 'super_admin' && !req.user.impersonated_by) {
        const access = checkTenantAccess(tenant);
        if (!access.ok) return res.status(403).json({ code: access.code, error: access.error });
      }
      if (tenant) {
        const w = await getTenantRates(effectiveTenantId);
        tenant = { ...tenant, wallet_balance: w.wallet_balance, gstin: w.gstin, rates: w.rates };
      }
    }

    res.json({
      id: u.id,
      name: u.name,
      email: u.email,
      role: req.user.role || u.role,
      tenant_id: effectiveTenantId,
      impersonated_by: req.user.impersonated_by || null,
      tenant,
    });
  } catch (e) { next(e); }
});

// Workspace Plan & Live Quota Usage (for Client Settings page)
router.get('/usage', requireAuth, requireTenant, async (req, res, next) => {
  try {
    const [[u]] = await pool.query(
      `SELECT
        (SELECT COUNT(*) FROM wa_numbers WHERE tenant_id=?) AS numbers,
        (SELECT COUNT(*) FROM users WHERE tenant_id=? AND role != 'super_admin') AS agents,
        (SELECT COUNT(*) FROM contacts WHERE tenant_id=?) AS contacts,
        (SELECT COUNT(*) FROM messages WHERE tenant_id=? AND direction='out' AND created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')) AS messages_month`,
      [req.tenantId, req.tenantId, req.tenantId, req.tenantId]
    );
    res.json({
      tenant: req.tenant,
      usage: {
        numbers: Number(u.numbers || 0),
        agents: Number(u.agents || 0),
        contacts: Number(u.contacts || 0),
        messages_month: Number(u.messages_month || 0),
      },
    });
  } catch (e) { next(e); }
});

module.exports = router;
