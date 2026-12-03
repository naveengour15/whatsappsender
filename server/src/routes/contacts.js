const express = require('express');
const multer = require('multer');
const pool = require('../db');
const { requireAuth } = require('../lib/auth');
const { normalizePhone, ensureConversation, getConversation } = require('../lib/conversations');
const { parseCsv } = require('../lib/csv');

const router = express.Router();
router.use(requireAuth);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

async function setTags(contactId, names) {
  await pool.query('DELETE FROM contact_tags WHERE contact_id=?', [contactId]);
  for (const raw of names || []) {
    const name = String(raw).trim().slice(0, 60);
    if (!name) continue;
    await pool.query('INSERT IGNORE INTO tags (name) VALUES (?)', [name]);
    await pool.query('INSERT IGNORE INTO contact_tags (contact_id, tag_id) SELECT ?, id FROM tags WHERE name=?', [contactId, name]);
  }
}

const LIST = `SELECT c.id, c.number_id, c.wa_id, c.bsuid, c.name, c.email, c.notes, c.opted_out, c.created_at,
  (SELECT GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR '||') FROM contact_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.contact_id=c.id) AS tag_list
  FROM contacts c`;

const shape = (r) => ({ ...r, tags: r.tag_list ? r.tag_list.split('||') : [], tag_list: undefined });

router.get('/tags', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT t.id, t.name, COUNT(ct.contact_id) AS count FROM tags t LEFT JOIN contact_tags ct ON ct.tag_id=t.id GROUP BY t.id ORDER BY t.name`);
  res.json(rows.map((r) => ({ ...r, count: Number(r.count) })));
});

router.delete('/tags/:id', async (req, res) => {
  await pool.query('DELETE FROM tags WHERE id=?', [req.params.id]);
  res.json({ ok: true });
});

router.get('/', async (req, res) => {
  const { number_id, q, tag } = req.query;
  if (!number_id) return res.status(400).json({ error: 'number_id chahiye' });
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = 50;
  const where = ['c.number_id=?']; const vals = [number_id];
  if (q) { where.push('(c.name LIKE ? OR c.ident LIKE ? OR c.email LIKE ?)'); vals.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (tag) { where.push('EXISTS (SELECT 1 FROM contact_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.contact_id=c.id AND t.name=?)'); vals.push(tag); }
  const w = where.join(' AND ');
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) total FROM contacts c WHERE ${w}`, vals);
  const [rows] = await pool.query(`${LIST} WHERE ${w} ORDER BY c.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, vals);
  res.json({ rows: rows.map(shape), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

router.post('/', async (req, res) => {
  const { number_id, phone, name, email, notes, tags } = req.body || {};
  const wa_id = normalizePhone(phone);
  if (!number_id || wa_id.length < 8) return res.status(400).json({ error: 'Sahi phone number daalo' });
  const [r] = await pool.query(
    `INSERT INTO contacts (number_id, wa_id, ident, name, email, notes) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE name=COALESCE(VALUES(name), name), email=COALESCE(VALUES(email), email), notes=COALESCE(VALUES(notes), notes), id=LAST_INSERT_ID(id)`,
    [number_id, wa_id, wa_id, name || null, email || null, notes || null]);
  await setTags(r.insertId, tags);
  const [[row]] = await pool.query(`${LIST} WHERE c.id=?`, [r.insertId]);
  res.json(shape(row));
});

router.post('/import', upload.single('file'), async (req, res) => {
  const numberId = Number(req.body.number_id);
  if (!numberId || !req.file) return res.status(400).json({ error: 'number_id aur CSV file chahiye' });
  const rows = parseCsv(req.file.buffer.toString('utf8'));
  if (!rows.length) return res.status(400).json({ error: 'File khali hai' });
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...names) => head.findIndex((h) => names.includes(h));
  let iP = find('phone', 'mobile', 'number', 'whatsapp', 'phone number', 'mobile number');
  let iN = find('name', 'full name', 'customer');
  let iE = find('email', 'e-mail');
  let iT = find('tags', 'tag', 'group');
  let data = rows.slice(1);
  if (iP < 0) { iP = 0; iN = rows[0].length > 1 ? 1 : -1; iE = -1; iT = -1; data = rows; } // header nahi hai
  let created = 0; let updated = 0; let skipped = 0;
  for (const r of data) {
    const wa_id = normalizePhone(r[iP]);
    if (wa_id.length < 8 || wa_id.length > 15) { skipped++; continue; }
    const name = iN >= 0 ? (r[iN] || '').trim() || null : null;
    const email = iE >= 0 ? (r[iE] || '').trim() || null : null;
    const [ins] = await pool.query(
      `INSERT INTO contacts (number_id, wa_id, ident, name, email) VALUES (?,?,?,?,?)
       ON DUPLICATE KEY UPDATE name=COALESCE(VALUES(name), name), email=COALESCE(VALUES(email), email), id=LAST_INSERT_ID(id)`,
      [numberId, wa_id, wa_id, name, email]);
    if (ins.affectedRows === 1) created++; else updated++;
    if (iT >= 0 && r[iT]) {
      const names = r[iT].split(/[;|]/).map((x) => x.trim()).filter(Boolean);
      for (const t of names) {
        await pool.query('INSERT IGNORE INTO tags (name) VALUES (?)', [t.slice(0, 60)]);
        await pool.query('INSERT IGNORE INTO contact_tags (contact_id, tag_id) SELECT ?, id FROM tags WHERE name=?', [ins.insertId, t.slice(0, 60)]);
      }
    }
  }
  res.json({ created, updated, skipped });
});

router.patch('/:id', async (req, res) => {
  const { name, email, notes, opted_out, tags } = req.body || {};
  const sets = []; const vals = [];
  if (name !== undefined) { sets.push('name=?'); vals.push(name || null); }
  if (email !== undefined) { sets.push('email=?'); vals.push(email || null); }
  if (notes !== undefined) { sets.push('notes=?'); vals.push(notes || null); }
  if (opted_out !== undefined) { sets.push('opted_out=?'); vals.push(opted_out ? 1 : 0); }
  if (sets.length) await pool.query(`UPDATE contacts SET ${sets.join(', ')} WHERE id=?`, [...vals, req.params.id]);
  if (Array.isArray(tags)) await setTags(req.params.id, tags);
  const [[row]] = await pool.query(`${LIST} WHERE c.id=?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Contact nahi mila' });
  res.json(shape(row));
});

router.delete('/:id', async (req, res) => {
  await pool.query('DELETE FROM contacts WHERE id=?', [req.params.id]);
  res.json({ ok: true });
});

// Contact se chat kholo (conversation bana deta hai agar nahi hai)
router.post('/:id/open', async (req, res) => {
  const [[c]] = await pool.query('SELECT number_id, wa_id, bsuid, name FROM contacts WHERE id=?', [req.params.id]);
  if (!c) return res.status(404).json({ error: 'Contact nahi mila' });
  const { conversationId } = await ensureConversation(c.number_id, c);
  res.json(await getConversation(conversationId));
});

module.exports = router;
