const express = require('express');
const multer = require('multer');
const pool = require('../db');
const { requireAuth, requireTenant } = require('../lib/auth');
const { assertNumberOwned } = require('../lib/tenant');
const { normalizePhone, ensureConversation, getConversation } = require('../lib/conversations');
const { parseCsv } = require('../lib/csv');

const router = express.Router();
router.use(requireAuth, requireTenant);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

async function setTags(tenantId, contactId, names) {
  await pool.query('DELETE FROM contact_tags WHERE contact_id=?', [contactId]);
  for (const raw of names || []) {
    const name = String(raw).trim().slice(0, 60);
    if (!name) continue;
    await pool.query('INSERT IGNORE INTO tags (tenant_id, name) VALUES (?,?)', [tenantId, name]);
    await pool.query('INSERT IGNORE INTO contact_tags (contact_id, tag_id) SELECT ?, id FROM tags WHERE tenant_id=? AND name=?', [contactId, tenantId, name]);
  }
}

const LIST = `SELECT c.id, c.number_id, c.wa_id, c.bsuid, c.name, c.email, c.notes, c.opted_out, c.created_at,
  (SELECT GROUP_CONCAT(t.name ORDER BY t.name SEPARATOR '||') FROM contact_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.contact_id=c.id) AS tag_list
  FROM contacts c`;

const shape = (r) => ({ ...r, tags: r.tag_list ? r.tag_list.split('||') : [], tag_list: undefined });

router.get('/tags', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT t.id, t.name, COUNT(ct.contact_id) AS count
       FROM tags t
       LEFT JOIN contact_tags ct ON ct.tag_id=t.id
       WHERE t.tenant_id=?
       GROUP BY t.id
       ORDER BY t.name`,
      [req.tenantId]
    );
    res.json(rows.map((r) => ({ ...r, count: Number(r.count) })));
  } catch (e) { next(e); }
});

router.delete('/tags/:id', async (req, res, next) => {
  try {
    await pool.query('DELETE FROM tags WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/', async (req, res, next) => {
  try {
    const { number_id, q, tag } = req.query;
    if (!number_id) return res.status(400).json({ error: 'number_id is required.' });
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = 50;
    const where = ['c.tenant_id=?', 'c.number_id=?'];
    const vals = [req.tenantId, number_id];
    if (q) { where.push('(c.name LIKE ? OR c.ident LIKE ? OR c.email LIKE ?)'); vals.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    if (tag) { where.push('EXISTS (SELECT 1 FROM contact_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.contact_id=c.id AND t.tenant_id=? AND t.name=?)'); vals.push(req.tenantId, tag); }
    const w = where.join(' AND ');
    const [[{ total }]] = await pool.query(`SELECT COUNT(*) total FROM contacts c WHERE ${w}`, vals);
    const [rows] = await pool.query(`${LIST} WHERE ${w} ORDER BY c.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, vals);
    res.json({ rows: rows.map(shape), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (e) { next(e); }
});

router.post('/', async (req, res, next) => {
  try {
    const { number_id, phone, name, email, notes, tags } = req.body || {};
    const wa_id = normalizePhone(phone);
    if (!number_id || wa_id.length < 8) return res.status(400).json({ error: 'Please enter a valid phone number.' });
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });

    // Enforce plan max_contacts quota (only for net-new contact)
    const [[exists]] = await pool.query('SELECT id FROM contacts WHERE number_id=? AND ident=?', [number_id, wa_id]);
    if (!exists) {
      const [[{ cnt }]] = await pool.query('SELECT COUNT(*) AS cnt FROM contacts WHERE tenant_id=?', [req.tenantId]);
      const maxContacts = req.tenant?.limits?.max_contacts || 2000;
      if (Number(cnt) >= maxContacts) {
        return res.status(403).json({ error: `Contact limit reached (${maxContacts}). Upgrade your plan to add more contacts.` });
      }
    }

    const [r] = await pool.query(
      `INSERT INTO contacts (tenant_id, number_id, wa_id, ident, name, email, notes) VALUES (?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE name=COALESCE(VALUES(name), name), email=COALESCE(VALUES(email), email), notes=COALESCE(VALUES(notes), notes), id=LAST_INSERT_ID(id)`,
      [req.tenantId, number_id, wa_id, wa_id, name || null, email || null, notes || null]
    );
    await setTags(req.tenantId, r.insertId, tags);
    const [[row]] = await pool.query(`${LIST} WHERE c.id=? AND c.tenant_id=?`, [r.insertId, req.tenantId]);
    res.json(shape(row));
  } catch (e) { next(e); }
});

router.post('/import', upload.single('file'), async (req, res, next) => {
  try {
    const numberId = Number(req.body.number_id);
    if (!numberId || !req.file) return res.status(400).json({ error: 'number_id and CSV file are required.' });
    if (!(await assertNumberOwned(req.tenantId, numberId))) return res.status(404).json({ error: 'Number not found.' });
    const rows = parseCsv(req.file.buffer.toString('utf8'));
    if (!rows.length) return res.status(400).json({ error: 'File is empty.' });

    const [[{ cnt: currentCount }]] = await pool.query('SELECT COUNT(*) AS cnt FROM contacts WHERE tenant_id=?', [req.tenantId]);
    const maxContacts = req.tenant?.limits?.max_contacts || 2000;
    let remainingSlots = Math.max(0, maxContacts - Number(currentCount));

    const head = rows[0].map((h) => h.trim().toLowerCase());
    const find = (...names) => head.findIndex((h) => names.includes(h));
    let iP = find('phone', 'mobile', 'number', 'whatsapp', 'phone number', 'mobile number');
    let iN = find('name', 'full name', 'customer');
    let iE = find('email', 'e-mail');
    let iT = find('tags', 'tag', 'group');
    let data = rows.slice(1);
    if (iP < 0) { iP = 0; iN = rows[0].length > 1 ? 1 : -1; iE = -1; iT = -1; data = rows; }
    let created = 0; let updated = 0; let skipped = 0;
    for (const r of data) {
      const wa_id = normalizePhone(r[iP]);
      if (wa_id.length < 8 || wa_id.length > 15) { skipped++; continue; }
      const [[dup]] = await pool.query('SELECT id FROM contacts WHERE number_id=? AND ident=?', [numberId, wa_id]);
      if (!dup && remainingSlots <= 0) { skipped++; continue; }
      const name = iN >= 0 ? (r[iN] || '').trim() || null : null;
      const email = iE >= 0 ? (r[iE] || '').trim() || null : null;
      const [ins] = await pool.query(
        `INSERT INTO contacts (tenant_id, number_id, wa_id, ident, name, email) VALUES (?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE name=COALESCE(VALUES(name), name), email=COALESCE(VALUES(email), email), id=LAST_INSERT_ID(id)`,
        [req.tenantId, numberId, wa_id, wa_id, name, email]
      );
      if (ins.affectedRows === 1) { created++; remainingSlots--; } else updated++;
      if (iT >= 0 && r[iT]) {
        const names = r[iT].split(/[;|]/).map((x) => x.trim()).filter(Boolean);
        for (const t of names) {
          const tn = t.slice(0, 60);
          await pool.query('INSERT IGNORE INTO tags (tenant_id, name) VALUES (?,?)', [req.tenantId, tn]);
          await pool.query('INSERT IGNORE INTO contact_tags (contact_id, tag_id) SELECT ?, id FROM tags WHERE tenant_id=? AND name=?', [ins.insertId, req.tenantId, tn]);
        }
      }
    }
    res.json({ created, updated, skipped });
  } catch (e) { next(e); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const { name, email, notes, opted_out, tags } = req.body || {};
    const sets = []; const vals = [];
    if (name !== undefined) { sets.push('name=?'); vals.push(name || null); }
    if (email !== undefined) { sets.push('email=?'); vals.push(email || null); }
    if (notes !== undefined) { sets.push('notes=?'); vals.push(notes || null); }
    if (opted_out !== undefined) { sets.push('opted_out=?'); vals.push(opted_out ? 1 : 0); }
    if (sets.length) await pool.query(`UPDATE contacts SET ${sets.join(', ')} WHERE id=? AND tenant_id=?`, [...vals, req.params.id, req.tenantId]);
    const [[row]] = await pool.query(`${LIST} WHERE c.id=? AND c.tenant_id=?`, [req.params.id, req.tenantId]);
    if (!row) return res.status(404).json({ error: 'Contact not found.' });
    if (Array.isArray(tags)) {
      await setTags(req.tenantId, row.id, tags);
      const [[updatedRow]] = await pool.query(`${LIST} WHERE c.id=? AND c.tenant_id=?`, [row.id, req.tenantId]);
      return res.json(shape(updatedRow));
    }
    res.json(shape(row));
  } catch (e) { next(e); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await pool.query('DELETE FROM contacts WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/:id/open', async (req, res, next) => {
  try {
    const [[c]] = await pool.query('SELECT number_id, wa_id, bsuid, name FROM contacts WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    if (!c) return res.status(404).json({ error: 'Contact not found.' });
    const { conversationId } = await ensureConversation(c.number_id, { ...c, tenant_id: req.tenantId });
    res.json(await getConversation(conversationId, req.tenantId));
  } catch (e) { next(e); }
});

module.exports = router;
