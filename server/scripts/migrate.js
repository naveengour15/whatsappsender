const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const fs = require('fs');
const mysql = require('mysql2/promise');

(async () => {
  const db = process.env.DB_NAME || 'fsr_whatsapp';
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true,
  });
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`USE \`${db}\``);
  await conn.query(fs.readFileSync(path.join(__dirname, '..', 'schema.sql'), 'utf8'));
  // Purane install ke liye naye columns (naya install schema.sql se hi bana leta hai)
  const addCol = async (table, col, ddl) => {
    const [r] = await conn.query(
      'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?', [db, table, col]);
    if (!r.length) await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN ${col} ${ddl}`);
  };
  await addCol('contacts', 'email', 'VARCHAR(150) NULL');
  await addCol('contacts', 'notes', 'TEXT NULL');
  await addCol('contacts', 'opted_out', 'TINYINT(1) NOT NULL DEFAULT 0');
  await addCol('conversations', 'assigned_to', 'INT NULL');
  await addCol('messages', 'reply_to_wamid', 'VARCHAR(190) NULL');
  await addCol('broadcasts', 'batch_size', 'INT NOT NULL DEFAULT 50');
  await addCol('broadcasts', 'batch_delay_sec', 'INT NOT NULL DEFAULT 15');
  await addCol('broadcasts', 'msg_delay_ms', 'INT NOT NULL DEFAULT 300');
  await addCol('broadcasts', 'total_batches', 'INT NOT NULL DEFAULT 1');
  await addCol('broadcasts', 'batches_completed', 'INT NOT NULL DEFAULT 0');
  await addCol('broadcasts', 'next_batch_at', 'DATETIME NULL');
  await addCol('broadcasts', 'source_type', "VARCHAR(20) NOT NULL DEFAULT 'contacts'");
  await addCol('broadcasts', 'source_filename', 'VARCHAR(255) NULL');
  await addCol('broadcast_recipients', 'batch_no', 'INT NOT NULL DEFAULT 1');
  console.log(`Database "${db}" ready.`);
  await conn.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
