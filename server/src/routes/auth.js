const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db');
const { sign, requireAuth } = require('../lib/auth');

const router = express.Router();

router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  const [[u]] = await pool.query('SELECT * FROM users WHERE email=?', [String(email || '').toLowerCase().trim()]);
  if (!u || !(await bcrypt.compare(String(password || ''), u.password_hash))) {
    return res.status(401).json({ error: 'Email ya password galat hai' });
  }
  res.json({ token: sign(u), user: { id: u.id, name: u.name, email: u.email, role: u.role } });
});

router.get('/me', requireAuth, async (req, res) => {
  const [[u]] = await pool.query('SELECT id, name, email, role FROM users WHERE id=?', [req.user.id]);
  if (!u) return res.status(401).json({ error: 'User nahi mila' });
  res.json(u);
});

module.exports = router;
