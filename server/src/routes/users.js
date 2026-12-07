const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db');
const { requireAuth, requireTenant, requireAdmin } = require('../lib/auth');

const router = express.Router();
router.use(requireAuth, requireTenant);

router.get('/', async (req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, email, role, created_at FROM users WHERE tenant_id=? AND role != 'super_admin' ORDER BY id`,
      [req.tenantId]
    );
    const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
    res.json(isAdmin ? rows : rows.map(({ id, name, role }) => ({ id, name, role })));
  } catch (e) { next(e); }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const { name, email, password, role } = req.body || {};
    if (!name || !email || !password || String(password).length < 6) {
      return res.status(400).json({ error: 'Name, email, and a 6+ character password are required.' });
    }

    // Enforce plan max_agents quota
    const [[{ cnt }]] = await pool.query(`SELECT COUNT(*) AS cnt FROM users WHERE tenant_id=? AND role != 'super_admin'`, [req.tenantId]);
    const maxAgents = req.tenant?.limits?.max_agents || 2;
    if (Number(cnt) >= maxAgents) {
      return res.status(403).json({ error: `Plan limit reached (${maxAgents} team member${maxAgents === 1 ? '' : 's'}). Upgrade your plan to add more.` });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const [[dup]] = await pool.query('SELECT id FROM users WHERE email=?', [cleanEmail]);
    if (dup) return res.status(409).json({ error: 'This email is already registered.' });

    const [r] = await pool.query(
      'INSERT INTO users (tenant_id, name, email, password_hash, role) VALUES (?,?,?,?,?)',
      [req.tenantId, String(name).trim(), cleanEmail, await bcrypt.hash(String(password), 10), role === 'admin' ? 'admin' : 'agent']
    );
    res.json({ id: r.insertId });
  } catch (e) { next(e); }
});

router.patch('/:id', requireAdmin, async (req, res, next) => {
  try {
    const { name, password, role } = req.body || {};
    const sets = []; const vals = [];
    if (name) { sets.push('name=?'); vals.push(String(name).trim()); }
    if (password) {
      if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
      sets.push('password_hash=?'); vals.push(await bcrypt.hash(String(password), 10));
    }
    if (role) {
      if (Number(req.params.id) === req.user.id && role !== 'admin') {
        return res.status(400).json({ error: 'You cannot remove your own admin role.' });
      }
      sets.push('role=?'); vals.push(role === 'admin' ? 'admin' : 'agent');
    }
    if (!sets.length) return res.status(400).json({ error: 'No changes provided.' });
    const [r] = await pool.query(
      `UPDATE users SET ${sets.join(', ')} WHERE id=? AND tenant_id=? AND role != 'super_admin'`,
      [...vals, req.params.id, req.tenantId]
    );
    if (!r.affectedRows) return res.status(404).json({ error: 'Team member not found.' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account.' });
    await pool.query('UPDATE conversations SET assigned_to=NULL WHERE assigned_to=? AND tenant_id=?', [req.params.id, req.tenantId]);
    await pool.query(`DELETE FROM users WHERE id=? AND tenant_id=? AND role != 'super_admin'`, [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
