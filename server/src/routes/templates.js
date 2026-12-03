const express = require('express');
const pool = require('../db');
const { requireAuth, requireAdmin } = require('../lib/auth');
const wa = require('../lib/whatsapp');

const router = express.Router();
router.use(requireAuth);

function toRow(numberId, t) {
  const comps = t.components || [];
  const body = comps.find((c) => c.type === 'BODY');
  const header = comps.find((c) => c.type === 'HEADER');
  const footer = comps.find((c) => c.type === 'FOOTER');
  const buttons = comps.find((c) => c.type === 'BUTTONS');
  const idx = [...String(body?.text || '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  return [
    numberId, t.id || null, t.name, t.language, t.category || null, t.status || null, body?.text || '',
    idx.length ? Math.max(...idx) : 0, header?.format || null, header?.text || null, footer?.text || null,
    buttons ? JSON.stringify(buttons.buttons || []) : null,
  ];
}

const UPSERT = `INSERT INTO templates (number_id, meta_id, name, language, category, status, body_text, var_count, header_format, header_text, footer_text, buttons_json)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  ON DUPLICATE KEY UPDATE meta_id=VALUES(meta_id), category=VALUES(category), status=VALUES(status), body_text=VALUES(body_text),
    var_count=VALUES(var_count), header_format=VALUES(header_format), header_text=VALUES(header_text), footer_text=VALUES(footer_text),
    buttons_json=VALUES(buttons_json), synced_at=CURRENT_TIMESTAMP`;

router.get('/', async (req, res) => {
  const { number_id } = req.query;
  if (!number_id) return res.status(400).json({ error: 'number_id chahiye' });
  const [rows] = await pool.query('SELECT * FROM templates WHERE number_id=? ORDER BY name, language', [number_id]);
  res.json(rows);
});

router.post('/sync', async (req, res) => {
  const n = await wa.getNumber(req.body?.number_id);
  if (!n) return res.status(404).json({ error: 'Number nahi mila' });
  try {
    const list = await wa.listTemplates(n);
    const keep = [];
    for (const t of list) {
      await pool.query(UPSERT, toRow(n.id, t));
      keep.push(`${t.name}|${t.language}`);
    }
    const [all] = await pool.query('SELECT id, name, language FROM templates WHERE number_id=?', [n.id]);
    const stale = all.filter((r) => !keep.includes(`${r.name}|${r.language}`)).map((r) => r.id);
    if (stale.length) await pool.query(`DELETE FROM templates WHERE id IN (${stale.map(() => '?').join(',')})`, stale);
    res.json({ count: list.length });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.post('/', requireAdmin, async (req, res) => {
  const { number_id, name, language, category, body, footer, examples } = req.body || {};
  const n = await wa.getNumber(number_id);
  if (!n) return res.status(404).json({ error: 'Number nahi mila' });
  if (!/^[a-z0-9_]{1,512}$/.test(name || '')) return res.status(400).json({ error: 'Naam sirf chhote letters, number aur underscore (jaise offer_diwali)' });
  if (!body || !body.trim()) return res.status(400).json({ error: 'Body likho' });
  const idx = [...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  const vars = idx.length ? Math.max(...idx) : 0;
  const ex = Array.isArray(examples) ? examples.map(String) : [];
  if (vars && ex.filter((x) => x.trim()).length < vars) return res.status(400).json({ error: `Meta ko har variable ka example chahiye (${vars} chahiye)` });
  const bodyComp = { type: 'BODY', text: body.trim() };
  if (vars) bodyComp.example = { body_text: [ex.slice(0, vars)] };
  const components = [bodyComp];
  if (footer && footer.trim()) components.push({ type: 'FOOTER', text: footer.trim() });
  try {
    const r = await wa.createTemplate(n, { name, language: language || 'en', category: category || 'MARKETING', components });
    await pool.query(UPSERT, toRow(n.id, { id: r.id, name, language: language || 'en', category: r.category || category, status: r.status || 'PENDING', components }));
    res.json({ ok: true, status: r.status || 'PENDING' });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

router.delete('/:id', requireAdmin, async (req, res) => {
  const [[t]] = await pool.query('SELECT * FROM templates WHERE id=?', [req.params.id]);
  if (!t) return res.status(404).json({ error: 'Nahi mila' });
  const n = await wa.getNumber(t.number_id);
  try { if (n) await wa.deleteTemplate(n, t.name); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  await pool.query('DELETE FROM templates WHERE name=? AND number_id=?', [t.name, t.number_id]);
  res.json({ ok: true });
});

module.exports = router;
