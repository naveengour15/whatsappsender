const jwt = require('jsonwebtoken');
const { getTenantWithPlan, checkTenantAccess } = require('./tenant');

const secret = () => process.env.JWT_SECRET || 'dev-secret';

function sign(user, extra = {}) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      name: user.name,
      tenant_id: user.tenant_id || null,
      ...extra,
    },
    secret(),
    { expiresIn: '7d' }
  );
}

function verify(token) {
  return jwt.verify(token, secret());
}

// Reads token from Authorization header or ?t= (for media img/video/audio tags)
function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.t;
  try {
    req.user = verify(token);
    if (req.user.role !== 'super_admin' && !req.user.tenant_id) {
      return res.status(401).json({ error: 'Session expired, please sign in again.' });
    }
    req.tenantId = req.user.tenant_id ? Number(req.user.tenant_id) : null;
    next();
  } catch {
    res.status(401).json({ error: 'Login required' });
  }
}

async function requireTenant(req, res, next) {
  try {
    if (!req.tenantId) {
      return res.status(403).json({ code: 'NO_TENANT', error: 'No workspace assigned to this account.' });
    }
    const tenant = await getTenantWithPlan(req.tenantId);
    // Allow impersonating super admin even if tenant is suspended/expired (for support)
    if (!req.user?.impersonated_by) {
      const access = checkTenantAccess(tenant);
      if (!access.ok) return res.status(403).json({ code: access.code, error: access.error });
    }
    req.tenant = tenant;
    next();
  } catch (e) {
    next(e);
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin' && req.user?.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only workspace admins can perform this action.' });
  }
  next();
}

function requireSuperAdmin(req, res, next) {
  if (req.user?.role !== 'super_admin') {
    return res.status(403).json({ error: 'Super Admin access required.' });
  }
  next();
}

module.exports = { sign, verify, requireAuth, requireTenant, requireAdmin, requireSuperAdmin };
