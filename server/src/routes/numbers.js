const express = require('express');
const pool = require('../db');
const { requireAuth, requireTenant, requireAdmin } = require('../lib/auth');
const { encrypt } = require('../lib/crypto');
const wa = require('../lib/whatsapp');
const { getTenantWebhookConfig, updateTenantWebhookConfig } = require('../lib/webhookConfig');

const router = express.Router();
router.use(requireAuth, requireTenant);

const LIST_SQL = `SELECT n.id, n.tenant_id, n.label, n.display_phone, n.verified_name, n.phone_number_id, n.waba_id,
  n.is_active, n.subscribed, n.created_at,
  (SELECT COALESCE(SUM(unread_count),0) FROM conversations WHERE number_id=n.id) AS unread
  FROM wa_numbers n`;

router.get('/', async (req, res, next) => {
  try {
    const [rows] = await pool.query(`${LIST_SQL} WHERE n.tenant_id=? ORDER BY n.id`, [req.tenantId]);
    res.json(rows.map((r) => ({ ...r, unread: Number(r.unread) })));
  } catch (e) { next(e); }
});

router.get('/webhook-info', requireAdmin, async (req, res, next) => {
  try {
    const wh = await getTenantWebhookConfig(req.tenantId, false);
    res.json({
      ...wh,
      embedded_signup: {
        enabled: !!(process.env.META_APP_ID && (wh.app_secret_set || process.env.META_APP_SECRET) && process.env.META_CONFIG_ID),
        app_id: process.env.META_APP_ID || '',
        config_id: process.env.META_CONFIG_ID || '',
        graph_version: process.env.GRAPH_VERSION || 'v21.0',
      },
    });
  } catch (e) { next(e); }
});

router.patch('/webhook-info', requireAdmin, async (req, res, next) => {
  try {
    const wh = await updateTenantWebhookConfig(req.tenantId, req.body || {});
    res.json({
      ...wh,
      embedded_signup: {
        enabled: !!(process.env.META_APP_ID && (wh.app_secret_set || process.env.META_APP_SECRET) && process.env.META_CONFIG_ID),
        app_id: process.env.META_APP_ID || '',
        config_id: process.env.META_CONFIG_ID || '',
        graph_version: process.env.GRAPH_VERSION || 'v21.0',
      },
    });
  } catch (e) { next(e); }
});

router.get('/webhook-logs', requireAdmin, async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, kind, ok, note, payload, created_at FROM webhook_logs WHERE tenant_id=? ORDER BY id DESC LIMIT 40',
      [req.tenantId]
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const { label, phone_number_id, waba_id, access_token, pin } = req.body || {};
    if (!label || !phone_number_id || !waba_id || !access_token) {
      return res.status(400).json({ error: 'Label, Phone Number ID, WABA ID, and Access Token are required.' });
    }

    // Enforce plan max_numbers quota
    const [[{ cnt }]] = await pool.query('SELECT COUNT(*) AS cnt FROM wa_numbers WHERE tenant_id=?', [req.tenantId]);
    const maxNumbers = req.tenant?.limits?.max_numbers || 1;
    if (Number(cnt) >= maxNumbers) {
      return res.status(403).json({ error: `Plan limit reached (${maxNumbers} WhatsApp number${maxNumbers === 1 ? '' : 's'}). Upgrade your plan to add more.` });
    }

    const pnid = String(phone_number_id).trim();
    const token = String(access_token).trim();
    const [[dup]] = await pool.query('SELECT id FROM wa_numbers WHERE phone_number_id=?', [pnid]);
    if (dup) return res.status(409).json({ error: 'This Phone Number ID is already connected.' });

    let info;
    try { info = await wa.getNumberInfo(token, pnid); }
    catch (e) { return res.status(400).json({ error: `Meta could not verify this number: ${e.message}` }); }

    const warnings = [];
    let subscribed = 0;
    try { await wa.subscribeWaba(token, String(waba_id).trim()); subscribed = 1; }
    catch (e) { warnings.push(`Webhook subscription failed: ${e.message}`); }
    if (pin) {
      try { await wa.registerNumber(token, pnid, String(pin)); }
      catch (e) { warnings.push(`Number registration failed: ${e.message}`); }
    }

    const [r] = await pool.query(
      `INSERT INTO wa_numbers (tenant_id, label, display_phone, verified_name, phone_number_id, waba_id, access_token_enc, subscribed)
       VALUES (?,?,?,?,?,?,?,?)`,
      [req.tenantId, String(label).trim(), info.display_phone_number || null, info.verified_name || null, pnid, String(waba_id).trim(), encrypt(token), subscribed]
    );
    const [[row]] = await pool.query(`${LIST_SQL} WHERE n.id=?`, [r.insertId]);
    res.json({ number: { ...row, unread: 0 }, warnings });
  } catch (e) { next(e); }
});

// 1-Click Meta Embedded Signup (OAuth code exchange -> verify -> subscribe WABA -> save)
router.post('/embedded-signup', requireAdmin, async (req, res, next) => {
  try {
    const { code, phone_number_id, waba_id, label } = req.body || {};
    if (!process.env.META_APP_ID || !process.env.META_APP_SECRET) {
      return res.status(400).json({ error: 'Meta Embedded Signup is not configured (META_APP_ID / META_APP_SECRET missing in server .env).' });
    }
    if (!code || !phone_number_id || !waba_id) {
      return res.status(400).json({ error: 'Incomplete Embedded Signup data from Meta. Please complete the popup flow.' });
    }

    const [[{ cnt }]] = await pool.query('SELECT COUNT(*) AS cnt FROM wa_numbers WHERE tenant_id=?', [req.tenantId]);
    const maxNumbers = req.tenant?.limits?.max_numbers || 1;
    if (Number(cnt) >= maxNumbers) {
      return res.status(403).json({ error: `Plan limit reached (${maxNumbers} WhatsApp number${maxNumbers === 1 ? '' : 's'}). Upgrade your plan first.` });
    }

    const pnid = String(phone_number_id).trim();
    const waba = String(waba_id).trim();
    const [[dup]] = await pool.query('SELECT id FROM wa_numbers WHERE phone_number_id=?', [pnid]);
    if (dup) return res.status(409).json({ error: 'This WhatsApp number is already connected.' });

    // Exchange OAuth code for Business Access Token
    const ver = process.env.GRAPH_VERSION || 'v21.0';
    const tokenRes = await fetch(
      `https://graph.facebook.com/${ver}/oauth/access_token?client_id=${encodeURIComponent(process.env.META_APP_ID)}&client_secret=${encodeURIComponent(process.env.META_APP_SECRET)}&code=${encodeURIComponent(code)}`,
      { signal: AbortSignal.timeout(15000) }
    );
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token) {
      return res.status(400).json({ error: tokenData?.error?.message || 'Failed to exchange Meta authorization code.' });
    }
    const token = tokenData.access_token;

    let info = {};
    try { info = await wa.getNumberInfo(token, pnid); }
    catch (e) { return res.status(400).json({ error: `Could not verify connected number: ${e.message}` }); }

    const warnings = [];
    let subscribed = 0;
    try { await wa.subscribeWaba(token, waba); subscribed = 1; }
    catch (e) { warnings.push(`Webhook subscription warning: ${e.message}`); }

    const finalLabel = String(label || info.verified_name || info.display_phone_number || 'WhatsApp').trim().slice(0, 100);
    const [r] = await pool.query(
      `INSERT INTO wa_numbers (tenant_id, label, display_phone, verified_name, phone_number_id, waba_id, access_token_enc, subscribed)
       VALUES (?,?,?,?,?,?,?,?)`,
      [req.tenantId, finalLabel, info.display_phone_number || null, info.verified_name || null, pnid, waba, encrypt(token), subscribed]
    );
    const [[row]] = await pool.query(`${LIST_SQL} WHERE n.id=?`, [r.insertId]);
    res.json({ number: { ...row, unread: 0 }, warnings });
  } catch (e) { next(e); }
});

router.post('/:id/resubscribe', requireAdmin, async (req, res, next) => {
  try {
    const n = await wa.getNumber(req.params.id);
    if (!n || Number(n.tenant_id) !== req.tenantId) return res.status(404).json({ error: 'Number not found.' });
    try {
      await wa.subscribeWaba(n.token, n.waba_id);
      await pool.query('UPDATE wa_numbers SET subscribed=1 WHERE id=? AND tenant_id=?', [n.id, req.tenantId]);
      res.json({ ok: true });
    } catch (e) {
      await pool.query('UPDATE wa_numbers SET subscribed=0 WHERE id=? AND tenant_id=?', [n.id, req.tenantId]);
      res.status(400).json({ error: e.message });
    }
  } catch (e) { next(e); }
});

router.patch('/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { label, phone_number_id, waba_id, access_token, is_active } = req.body || {};
    const cur = await wa.getNumber(id);
    if (!cur || Number(cur.tenant_id) !== req.tenantId) return res.status(404).json({ error: 'Number not found.' });

    const sets = []; const vals = [];
    if (label !== undefined && String(label).trim()) { sets.push('label=?'); vals.push(String(label).trim()); }
    if (waba_id !== undefined && String(waba_id).trim()) { sets.push('waba_id=?'); vals.push(String(waba_id).trim()); }
    if (typeof is_active === 'boolean') { sets.push('is_active=?'); vals.push(is_active ? 1 : 0); }

    const nextPnid = phone_number_id !== undefined && String(phone_number_id).trim() ? String(phone_number_id).trim() : null;
    if (nextPnid && nextPnid !== cur.phone_number_id) {
      const [[dup]] = await pool.query('SELECT id FROM wa_numbers WHERE phone_number_id=? AND id != ?', [nextPnid, id]);
      if (dup) return res.status(409).json({ error: 'This Phone Number ID is already connected.' });
      sets.push('phone_number_id=?'); vals.push(nextPnid);
    }

    const nextToken = access_token !== undefined && String(access_token).trim() ? String(access_token).trim() : null;
    if (nextToken) {
      sets.push('access_token_enc=?'); vals.push(encrypt(nextToken));
    }

    if (!sets.length) return res.status(400).json({ error: 'No changes provided.' });

    // If token or phone_number_id changed, refresh display_phone & verified_name from Meta (non-blocking if Meta errors only on optional refresh)
    if (nextToken || (nextPnid && nextPnid !== cur.phone_number_id)) {
      try {
        const info = await wa.getNumberInfo(nextToken || cur.token, nextPnid || cur.phone_number_id);
        if (info?.display_phone_number) { sets.push('display_phone=?'); vals.push(info.display_phone_number); }
        if (info?.verified_name) { sets.push('verified_name=?'); vals.push(info.verified_name); }
      } catch (e) {
        return res.status(400).json({ error: `Meta could not verify updated credentials: ${e.message}` });
      }
    }

    await pool.query(`UPDATE wa_numbers SET ${sets.join(', ')} WHERE id=? AND tenant_id=?`, [...vals, id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    await pool.query('DELETE FROM wa_numbers WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
