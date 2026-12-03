const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db');
const { requireAuth, requireAdmin } = require('../lib/auth');

const router = express.Router();
router.use(requireAuth);

// Assign dropdown ke liye sab login users ko list milti hai
router.get('/', async (req, res) => {
  const [rows] = await pool.query('SELECT id, name, email, role, created_at FROM users ORDER BY id');
  res.json(req.user.role === 'admin' ? rows : rows.map(({ id, name, role }) => ({ id, name, role })));
});

router.post('/', requireAdmin, async (req, res) => {
  const { name, email, password, role } = req.body || {};
  if (!name || !email || !password || String(password).length < 6) return res.status(400).json({ error: 'Naam, email aur 6+ character ka password chahiye' });
  const [[dup]] = await pool.query('SELECT id FROM users WHERE email=?', [String(email).toLowerCase().trim()]);
  if (dup) return res.status(409).json({ error: 'Ye email pehle se hai' });
  const [r] = await pool.query('INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,?)', [
    String(name).trim(), String(email).toLowerCase().trim(), await bcrypt.hash(String(password), 10), role === 'admin' ? 'admin' : 'agent']);
  res.json({ id: r.insertId });
});

router.patch('/:id', requireAdmin, async (req, res) => {
  const { name, password, role } = req.body || {};
  const sets = []; const vals = [];
  if (name) { sets.push('name=?'); vals.push(String(name).trim()); }
  if (password) {
    if (String(password).length < 6) return res.status(400).json({ error: 'Password 6+ character ka ho' });
    sets.push('password_hash=?'); vals.push(await bcrypt.hash(String(password), 10));
  }
  if (role) {
    if (Number(req.params.id) === req.user.id && role !== 'admin') return res.status(400).json({ error: 'Apna admin role khud nahi hata sakte' });
    sets.push('role=?'); vals.push(role === 'admin' ? 'admin' : 'agent');
  }
  if (!sets.length) return res.status(400).json({ error: 'Kuch change nahi bheja' });
  await pool.query(`UPDATE users SET ${sets.join(', ')} WHERE id=?`, [...vals, req.params.id]);
  res.json({ ok: true });
});

router.delete('/:id', requireAdmin, async (req, res) => {
  if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'Khud ko delete nahi kar sakte' });
  await pool.query('UPDATE conversations SET assigned_to=NULL WHERE assigned_to=?', [req.params.id]);
  await pool.query('DELETE FROM users WHERE id=?', [req.params.id]);
  res.json({ ok: true });
});

module.exports = router;
