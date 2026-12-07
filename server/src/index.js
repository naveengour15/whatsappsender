const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const express = require('express');
const http = require('http');
const fs = require('fs');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');
const pool = require('./db');
const { verify } = require('./lib/auth');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });
app.set('io', io);

io.use((socket, next) => {
  try { socket.user = verify(socket.handshake.auth?.token); next(); }
  catch { next(new Error('unauthorized')); }
});

// Per-tenant Socket.io room isolation (zero cross-tenant leakage)
io.on('connection', (socket) => {
  if (socket.user?.tenant_id) {
    socket.join(`tenant:${socket.user.tenant_id}`);
  }
  if (socket.user?.role === 'super_admin') {
    socket.join('super_admin');
  }
});

app.use(cors());
app.use('/webhook/razorpay', require('./routes/razorpayWebhook')); // raw body required before json parser
app.use('/webhook', require('./routes/webhook')); // raw body required before json parser
app.use(express.json());
app.use('/api/auth', require('./routes/auth'));
app.use('/api/public', require('./routes/public'));
app.use('/api/numbers', require('./routes/numbers'));
app.use('/api/conversations', require('./routes/conversations'));
app.use('/api/media', require('./routes/media'));
app.use('/api/templates', require('./routes/templates'));
app.use('/api/contacts', require('./routes/contacts'));
app.use('/api/users', require('./routes/users'));
app.use('/api/quick-replies', require('./routes/quickreplies'));
app.use('/api/broadcasts', require('./routes/broadcasts'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/billing', require('./routes/billing'));
app.use('/api/super', require('./routes/superadmin'));

// Serve uploaded white-label client logos
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Production: serve built React app (never cache index.html so fresh builds load immediately)
const dist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('index.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
    },
  }));
  app.get('*', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.sendFile(path.join(dist, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

async function seedBootstrap() {
  // Ensure default tenant #1 exists
  const [[{ tc }]] = await pool.query('SELECT COUNT(*) tc FROM tenants');
  if (tc === 0) {
    const [[ent]] = await pool.query(`SELECT id FROM plans WHERE name='Enterprise' LIMIT 1`);
    await pool.query(`INSERT INTO tenants (id, name, slug, plan_id, status) VALUES (1, 'Default Workspace', 'default', ?, 'active')`, [ent?.id || null]);
  }

  // Seed initial workspace admin if no tenant users exist
  const [[{ c }]] = await pool.query(`SELECT COUNT(*) c FROM users WHERE role != 'super_admin'`);
  if (c === 0) {
    const email = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
    if (email && process.env.ADMIN_PASSWORD) {
      await pool.query('INSERT INTO users (tenant_id,name,email,password_hash,role) VALUES (?,?,?,?,?)', [
        1, process.env.ADMIN_NAME || 'Admin', email, await bcrypt.hash(process.env.ADMIN_PASSWORD, 10), 'admin',
      ]);
      console.log(`Admin created: ${email}`);
    } else {
      console.warn('ADMIN_EMAIL / ADMIN_PASSWORD not set, skipping initial admin seed');
    }
  }

  // Optional: seed Super Admin from env if configured and none exists yet
  const superEmail = (process.env.SUPER_ADMIN_EMAIL || '').toLowerCase().trim();
  const superPass = String(process.env.SUPER_ADMIN_PASSWORD || '').trim();
  if (superEmail && superPass) {
    const [[{ sc }]] = await pool.query(`SELECT COUNT(*) sc FROM users WHERE role='super_admin'`);
    if (sc === 0) {
      const [[dup]] = await pool.query('SELECT id FROM users WHERE email=? LIMIT 1', [superEmail]);
      if (dup) {
        console.warn(`Super Admin seed skipped: email "${superEmail}" already exists as non-super user. Run "npm run superadmin:sync" to promote/reset.`);
      } else {
        await pool.query('INSERT INTO users (tenant_id,name,email,password_hash,role) VALUES (?,?,?,?,?)', [
          null, process.env.SUPER_ADMIN_NAME || 'Super Admin', superEmail, await bcrypt.hash(superPass, 10), 'super_admin',
        ]);
        console.log(`Super Admin created: ${superEmail}`);
      }
    }
  }
}

process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err?.message || err));
process.on('uncaughtException', (err) => console.error('Uncaught exception:', err?.message || err));

const port = Number(process.env.PORT || 4000);
(async () => {
  await seedBootstrap();
  await pool.query('DELETE FROM webhook_logs WHERE created_at < (NOW() - INTERVAL 14 DAY)');
  require('./lib/broadcastRunner').start(io);
  server.listen(port, () => console.log(`FSR WhatsApp Sender server :${port}`));
})().catch((e) => { console.error('Start fail:', e.message); process.exit(1); });
