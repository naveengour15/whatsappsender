const express = require('express');
const pool = require('../db');
const { requireAuth } = require('../lib/auth');
const { renderTemplate } = require('../lib/conversations');

const router = express.Router();
router.use(requireAuth);

const COUNTS = `(SELECT COUNT(*) FROM broadcast_recipients r WHERE r.broadcast_id=b.id) AS total,
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.broadcast_id=b.id AND r.status IN ('sent','delivered','read')) AS sent,
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.broadcast_id=b.id AND r.status IN ('delivered','read')) AS delivered,
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.broadcast_id=b.id AND r.status='read') AS read_count,
  (SELECT COUNT(*) FROM broadcast_recipients r WHERE r.broadcast_id=b.id AND r.status='failed') AS failed`;

const nums = (r) => ({ ...r, total: +r.total, sent: +r.sent, delivered: +r.delivered, read_count: +r.read_count, failed: +r.failed });

async function audience(numberId, a = {}) {
  const where = ['c.number_id=?', 'c.opted_out=0', 'c.wa_id IS NOT NULL']; const vals = [numberId];
  if (a.mode === 'tags' && a.tags?.length) {
    where.push(`EXISTS (SELECT 1 FROM contact_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.contact_id=c.id AND t.name IN (${a.tags.map(() => '?').join(',')}))`);
    vals.push(...a.tags);
  } else if (a.mode === 'ids') {
    if (!a.ids?.length) return [];
    where.push(`c.id IN (${a.ids.map(() => '?').join(',')})`); vals.push(...a.ids);
  }
  const [rows] = await pool.query(`SELECT c.id, c.wa_id, c.name, c.email FROM contacts c WHERE ${where.join(' AND ')} ORDER BY c.id LIMIT 5000`, vals);
  return rows;
}

router.post('/audience-count', async (req, res) => {
  const rows = await audience(req.body?.number_id, req.body?.audience);
  res.json({ count: rows.length });
});

router.get('/', async (req, res) => {
  const { number_id } = req.query;
  if (!number_id) return res.status(400).json({ error: 'number_id chahiye' });
  const [rows] = await pool.query(`SELECT b.*, ${COUNTS} FROM broadcasts b WHERE b.number_id=? ORDER BY b.id DESC LIMIT 100`, [number_id]);
  res.json(rows.map(nums));
});

router.get('/:id', async (req, res) => {
  const [[b]] = await pool.query(`SELECT b.*, ${COUNTS} FROM broadcasts b WHERE b.id=?`, [req.params.id]);
  if (!b) return res.status(404).json({ error: 'Broadcast nahi mila' });
  const st = req.query.status;
  const [recips] = await pool.query(
    `SELECT id, phone, name, status, error_text, sent_at FROM broadcast_recipients WHERE broadcast_id=? ${st ? 'AND status=?' : ''} ORDER BY id LIMIT 300`,
    st ? [b.id, st] : [b.id]);
  res.json({ broadcast: nums(b), recipients: recips });
});

router.post('/', async (req, res) => {
  const { number_id, name, template_id, audience: aud, vars, header_media_url, scheduled_at } = req.body || {};
  if (!number_id || !name || !template_id) return res.status(400).json({ error: 'Naam, number aur template chahiye' });
  const [[t]] = await pool.query('SELECT * FROM templates WHERE id=? AND number_id=?', [template_id, number_id]);
  if (!t) return res.status(404).json({ error: 'Template nahi mila' });
  if (t.status !== 'APPROVED') return res.status(400).json({ error: `Template approved nahi hai (${t.status})` });
  const fmt = ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format) ? t.header_format : null;
  if (fmt && !header_media_url) return res.status(400).json({ error: `Header ke liye ${fmt.toLowerCase()} ka public URL chahiye` });
  const mapping = Array.isArray(vars) ? vars : [];
  if (mapping.length < t.var_count) return res.status(400).json({ error: `Template me ${t.var_count} variable hain, sabka source chuno` });
  for (const v of mapping.slice(0, t.var_count)) {
    if (v.type === 'text' && !String(v.value || '').trim()) return res.status(400).json({ error: 'Fixed text wale variable ki value bharo' });
  }

  const contacts = await audience(number_id, aud);
  if (!contacts.length) return res.status(400).json({ error: 'Is audience me koi contact nahi mila (opted-out hata diye jate hain)' });

  const when = scheduled_at ? new Date(scheduled_at) : null;
  const future = when && when.getTime() > Date.now() + 30000;
  const [r] = await pool.query(
    `INSERT INTO broadcasts (number_id, name, template_name, language, body_text, header_media_url, status, scheduled_at, created_by)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [number_id, String(name).trim(), t.name, t.language, t.body_text, fmt ? header_media_url : null, future ? 'scheduled' : 'running', future ? when : null, req.user.id]);

  const rows = contacts.map((c) => {
    const params = mapping.slice(0, t.var_count).map((v) => {
      if (v.type === 'text') return String(v.value).trim();
      if (v.field === 'phone') return c.wa_id;
      if (v.field === 'email') return c.email || '';
      return c.name || c.wa_id; // name na ho to number
    });
    return [r.insertId, c.id, c.wa_id, c.name, JSON.stringify(params)];
  });
  for (let i = 0; i < rows.length; i += 500) {
    await pool.query('INSERT INTO broadcast_recipients (broadcast_id, contact_id, phone, name, params_json) VALUES ?', [rows.slice(i, i + 500)]);
  }
  res.json({ id: r.insertId, total: rows.length, sample: renderTemplate(t.body_text, JSON.parse(rows[0][4])) });
});

const setStatus = (to, from) => async (req, res) => {
  const [r] = await pool.query(`UPDATE broadcasts SET status=? WHERE id=? AND status IN (${from.map(() => '?').join(',')})`, [to, req.params.id, ...from]);
  if (!r.affectedRows) return res.status(400).json({ error: 'Is halat me ye nahi ho sakta' });
  if (to === 'cancelled') await pool.query(`UPDATE broadcasts SET finished_at=? WHERE id=?`, [new Date(), req.params.id]);
  res.json({ ok: true });
};
router.post('/:id/pause', setStatus('paused', ['running', 'scheduled']));
router.post('/:id/resume', setStatus('running', ['paused']));
router.post('/:id/cancel', setStatus('cancelled', ['running', 'scheduled', 'paused']));

router.post('/:id/retry-failed', async (req, res) => {
  const [r] = await pool.query(`UPDATE broadcast_recipients SET status='pending', error_text=NULL WHERE broadcast_id=? AND status='failed'`, [req.params.id]);
  if (r.affectedRows) await pool.query(`UPDATE broadcasts SET status='running', finished_at=NULL WHERE id=? AND status IN ('done','paused')`, [req.params.id]);
  res.json({ retried: r.affectedRows });
});

router.delete('/:id', async (req, res) => {
  const [[b]] = await pool.query('SELECT status FROM broadcasts WHERE id=?', [req.params.id]);
  if (b?.status === 'running') return res.status(400).json({ error: 'Chal rahe broadcast ko pehle pause ya cancel karo' });
  await pool.query('DELETE FROM broadcasts WHERE id=?', [req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
