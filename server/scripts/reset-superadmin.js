const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const bcrypt = require('bcryptjs');
const mysql = require('mysql2/promise');

(async () => {
  const emailArg = process.argv[2];
  const passArg = process.argv[3];
  const nameArg = process.argv[4];

  const email = String(emailArg || process.env.SUPER_ADMIN_EMAIL || '').toLowerCase().trim();
  const password = String(passArg || process.env.SUPER_ADMIN_PASSWORD || '').trim();
  const name = String(nameArg || process.env.SUPER_ADMIN_NAME || 'Platform Super Admin').trim();

  if (!email || !email.includes('@')) {
    console.error('Error: SUPER_ADMIN_EMAIL is missing or invalid in server/.env (or pass as 1st argument).');
    process.exit(1);
  }
  if (!password || password.length < 6) {
    console.error('Error: SUPER_ADMIN_PASSWORD must be at least 6 characters in server/.env (or pass as 2nd argument).');
    process.exit(1);
  }

  const db = process.env.DB_NAME || 'fsr_whatsapp';
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: db,
  });

  // Ensure role ENUM includes super_admin & tenant_id column exists
  await conn.query(`ALTER TABLE users MODIFY COLUMN role ENUM('super_admin','admin','agent') NOT NULL DEFAULT 'agent'`);
  const [tCol] = await conn.query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?',
    [db, 'users', 'tenant_id']
  );
  if (!tCol.length) {
    await conn.query('ALTER TABLE users ADD COLUMN tenant_id INT NULL AFTER id');
  }

  const hash = await bcrypt.hash(password, 10);

  // 1. If a user with this email already exists, promote/reset it as super_admin
  const [[existingByEmail]] = await conn.query('SELECT id, role FROM users WHERE email=? LIMIT 1', [email]);
  if (existingByEmail) {
    await conn.query(
      'UPDATE users SET tenant_id=NULL, name=?, password_hash=?, role=? WHERE id=?',
      [name, hash, 'super_admin', existingByEmail.id]
    );
    console.log(`Super Admin updated successfully! Email: ${email} (User #${existingByEmail.id})`);
  } else {
    // 2. If another super_admin already exists, update its email & password to match .env / args
    const [[existingSuper]] = await conn.query("SELECT id, email FROM users WHERE role='super_admin' ORDER BY id ASC LIMIT 1");
    if (existingSuper) {
      await conn.query(
        'UPDATE users SET tenant_id=NULL, name=?, email=?, password_hash=? WHERE id=?',
        [name, email, hash, existingSuper.id]
      );
      console.log(`Super Admin credentials updated! Old email: ${existingSuper.email} -> New email: ${email}`);
    } else {
      // 3. Otherwise create fresh super_admin
      const [ins] = await conn.query(
        'INSERT INTO users (tenant_id, name, email, password_hash, role) VALUES (NULL, ?, ?, ?, ?)',
        [name, email, hash, 'super_admin']
      );
      console.log(`Super Admin created successfully! Email: ${email} (User #${ins.insertId})`);
    }
  }

  await conn.end();
})().catch((e) => {
  console.error('Failed to sync Super Admin:', e.message);
  process.exit(1);
});
