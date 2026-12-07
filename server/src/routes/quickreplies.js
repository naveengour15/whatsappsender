const express = require('express');
const pool = require('../db');
const { requireAuth, requireTenant } = require('../lib/auth');

const router = express.Router();
router.use(requireAuth, requireTenant);

router.get('/', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, shortcut, body FROM quick_replies WHERE tenant_id=? ORDER BY shortcut',
      [req.tenantId]
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/', async (req, res, next) => {
  try {
    const shortcut = String(req.body?.shortcut || '').trim().replace(/^\//, '').toLowerCase().replace(/\s+/g, '-');
    const body = String(req.body?.body || '').trim();
    if (!shortcut || !body) return res.status(400).json({ error: 'Both shortcut and message are required.' });
    try {
      const [r] = await pool.query(
        'INSERT INTO quick_replies (tenant_id, shortcut, body) VALUES (?,?,?)',
        [req.tenantId, shortcut.slice(0, 40), body]
      );
      res.json({ id: r.insertId, shortcut, body });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This shortcut already exists.' });
      throw e;
    }
  } catch (e) { next(e); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await pool.query('DELETE FROM quick_replies WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
