const jwt = require('jsonwebtoken');

const secret = () => process.env.JWT_SECRET || 'dev-secret';

function sign(user) {
  return jwt.sign({ id: user.id, role: user.role, name: user.name }, secret(), { expiresIn: '7d' });
}

function verify(token) {
  return jwt.verify(token, secret());
}

// Header ya ?t= (img/audio tags ke liye) dono se token le leta hai
function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.t;
  try {
    req.user = verify(token);
    next();
  } catch {
    res.status(401).json({ error: 'Login required' });
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Sirf admin ye kar sakta hai' });
  next();
}

module.exports = { sign, verify, requireAuth, requireAdmin };
