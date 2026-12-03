const express = require('express');
const pool = require('../db');
const { requireAuth, requireAdmin } = require('../lib/auth');
const { encrypt } = require('../lib/crypto');
const wa = require('../lib/whatsapp');

const router = express.Router();
router.use(requireAuth);

const LIST_SQL = `SELECT n.id, n.label, n.display_phone, n.verified_name, n.phone_number_id, n.waba_id,
  n.is_active, n.subscribed, n.created_at,
  (SELECT COALESCE(SUM(unread_count),0) FROM conversations WHERE number_id=n.id) AS unread
  FROM wa_numbers n`;

router.get('/', async (req, res) => {
  const [rows] = await pool.query(`${LIST_SQL} ORDER BY n.id`);
  res.json(rows.map((r) => ({ ...r, unread: Number(r.unread) })));
});

router.get('/webhook-info', requireAdmin, (req, res) => {
  res.json({ verify_token: process.env.WEBHOOK_VERIFY_TOKEN || '', signature_check: !!process.env.META_APP_SECRET });
});

router.get('/webhook-logs', requireAdmin, async (req, res) => {
  const [rows] = await pool.query('SELECT id, kind, ok, note, payload, created_at FROM webhook_logs ORDER BY id DESC LIMIT 40');
  res.json(rows);
});

router.post('/', requireAdmin, async (req, res) => {
  const { label, phone_number_id, waba_id, access_token, pin } = req.body || {};
  if (!label || !phone_number_id || !waba_id || !access_token) {
    return res.status(400).json({ error: 'Label, Phone Number ID, WABA ID aur Access Token chahiye' });
  }
  const pnid = String(phone_number_id).trim();
  const token = String(access_token).trim();
  const [[dup]] = await pool.query('SELECT id FROM wa_numbers WHERE phone_number_id=?', [pnid]);
  if (dup) return res.status(409).json({ error: 'Ye number pehle se add hai' });

  let info;
  try { info = await wa.getNumberInfo(token, pnid); }
  catch (e) { return res.status(400).json({ error: `Meta ne number verify nahi kiya: ${e.message}` }); }

  const warnings = [];
  let subscribed = 0;
  try { await wa.subscribeWaba(token, String(waba_id).trim()); subscribed = 1; }
  catch (e) { warnings.push(`Webhook subscribe nahi hua: ${e.message}`); }
  if (pin) {
    try { await wa.registerNumber(token, pnid, String(pin)); }
    catch (e) { warnings.push(`Number register nahi hua: ${e.message}`); }
  }

  const [r] = await pool.query(
    `INSERT INTO wa_numbers (label, display_phone, verified_name, phone_number_id, waba_id, access_token_enc, subscribed)
     VALUES (?,?,?,?,?,?,?)`,
    [String(label).trim(), info.display_phone_number || null, info.verified_name || null, pnid, String(waba_id).trim(), encrypt(token), subscribed]
  );
  const [[row]] = await pool.query(`${LIST_SQL} WHERE n.id=?`, [r.insertId]);
  res.json({ number: { ...row, unread: 0 }, warnings });
});

router.post('/:id/resubscribe', requireAdmin, async (req, res) => {
  const n = await wa.getNumber(req.params.id);
  if (!n) return res.status(404).json({ error: 'Number nahi mila' });
  try {
    await wa.subscribeWaba(n.token, n.waba_id);
    await pool.query('UPDATE wa_numbers SET subscribed=1 WHERE id=?', [n.id]);
    res.json({ ok: true });
  } catch (e) {
    await pool.query('UPDATE wa_numbers SET subscribed=0 WHERE id=?', [n.id]);
    res.status(400).json({ error: e.message });
  }
});

router.patch('/:id', requireAdmin, async (req, res) => {
  const { label, access_token, is_active } = req.body || {};
  const sets = []; const vals = [];
  if (label) { sets.push('label=?'); vals.push(String(label).trim()); }
  if (access_token) { sets.push('access_token_enc=?'); vals.push(encrypt(String(access_token).trim())); }
  if (typeof is_active === 'boolean') { sets.push('is_active=?'); vals.push(is_active ? 1 : 0); }
  if (!sets.length) return res.status(400).json({ error: 'Kuch change nahi bheja' });
  await pool.query(`UPDATE wa_numbers SET ${sets.join(', ')} WHERE id=?`, [...vals, req.params.id]);
  res.json({ ok: true });
});

router.delete('/:id', requireAdmin, async (req, res) => {
  await pool.query('DELETE FROM wa_numbers WHERE id=?', [req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
