const express = require('express');
const pool = require('../db');
const { requireAuth } = require('../lib/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const [rows] = await pool.query('SELECT id, shortcut, body FROM quick_replies ORDER BY shortcut');
  res.json(rows);
});

router.post('/', async (req, res) => {
  const shortcut = String(req.body?.shortcut || '').trim().replace(/^\//, '').toLowerCase().replace(/\s+/g, '-');
  const body = String(req.body?.body || '').trim();
  if (!shortcut || !body) return res.status(400).json({ error: 'Shortcut aur message dono chahiye' });
  try {
    const [r] = await pool.query('INSERT INTO quick_replies (shortcut, body) VALUES (?,?)', [shortcut.slice(0, 40), body]);
    res.json({ id: r.insertId, shortcut, body });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Ye shortcut pehle se hai' });
    throw e;
  }
});

router.delete('/:id', async (req, res) => {
  await pool.query('DELETE FROM quick_replies WHERE id=?', [req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
