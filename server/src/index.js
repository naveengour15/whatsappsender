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

app.use(cors());
app.use('/webhook', require('./routes/webhook')); // raw body chahiye, json parser se pehle
app.use(express.json());
app.use('/api/auth', require('./routes/auth'));
app.use('/api/numbers', require('./routes/numbers'));
app.use('/api/conversations', require('./routes/conversations'));
app.use('/api/media', require('./routes/media'));
app.use('/api/templates', require('./routes/templates'));
app.use('/api/contacts', require('./routes/contacts'));
app.use('/api/users', require('./routes/users'));
app.use('/api/quick-replies', require('./routes/quickreplies'));
app.use('/api/broadcasts', require('./routes/broadcasts'));
app.use('/api/dashboard', require('./routes/dashboard'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Production: built React app yahin se serve hoga
const dist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

async function seedAdmin() {
  const [[{ c }]] = await pool.query('SELECT COUNT(*) c FROM users');
  if (c > 0) return;
  const email = (process.env.ADMIN_EMAIL || '').toLowerCase();
  if (!email || !process.env.ADMIN_PASSWORD) return console.warn('ADMIN_EMAIL / ADMIN_PASSWORD set nahi, admin nahi bana');
  await pool.query('INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,?)', [
    process.env.ADMIN_NAME || 'Admin', email, await bcrypt.hash(process.env.ADMIN_PASSWORD, 10), 'admin']);
  console.log(`Admin ban gaya: ${email}`);
}

process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err?.message || err));
process.on('uncaughtException', (err) => console.error('Uncaught exception:', err?.message || err));

const port = Number(process.env.PORT || 4000);
(async () => {
  await seedAdmin();
  await pool.query('DELETE FROM webhook_logs WHERE created_at < (NOW() - INTERVAL 14 DAY)');
  require('./lib/broadcastRunner').start(io);
  server.listen(port, () => console.log(`FSR WhatsApp Sender server :${port}`));
})().catch((e) => { console.error('Start fail:', e.message); process.exit(1); });
