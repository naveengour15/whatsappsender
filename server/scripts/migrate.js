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

  const addCol = async (table, col, ddl) => {
    const [r] = await conn.query(
      'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND COLUMN_NAME=?',
      [db, table, col]
    );
    if (!r.length) await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN ${col} ${ddl}`);
  };

  const addIndex = async (table, indexName, colsSql, unique = false) => {
    const [r] = await conn.query(
      'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND INDEX_NAME=?',
      [db, table, indexName]
    );
    if (!r.length) {
      await conn.query(`ALTER TABLE \`${table}\` ADD ${unique ? 'UNIQUE INDEX' : 'INDEX'} \`${indexName}\` (${colsSql})`);
    }
  };

  const dropSingleUnique = async (table, colName) => {
    const [rows] = await conn.query(
      `SELECT INDEX_NAME, COUNT(*) AS cnt, MAX(COLUMN_NAME) AS col
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA=? AND TABLE_NAME=? AND NON_UNIQUE=0 AND INDEX_NAME != 'PRIMARY'
       GROUP BY INDEX_NAME`,
      [db, table]
    );
    for (const idx of rows) {
      if (Number(idx.cnt) === 1 && idx.col === colName) {
        await conn.query(`ALTER TABLE \`${table}\` DROP INDEX \`${idx.INDEX_NAME}\``);
      }
    }
  };

  // Legacy feature columns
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

  // ---- Phase 1: Multi-Tenant SaaS Columns (Zero Data Loss) ----
  // 1. Seed default SaaS plans if none exist
  const [[{ planCount }]] = await conn.query('SELECT COUNT(*) AS planCount FROM plans');
  if (planCount === 0) {
    await conn.query(
      `INSERT INTO plans (name, price_monthly, max_numbers, max_agents, max_contacts, monthly_messages, features_json) VALUES
       ('Starter', 999, 1, 2, 2500, 5000, '{"broadcasts":true,"excel_upload":true}'),
       ('Growth', 2499, 3, 5, 15000, 25000, '{"broadcasts":true,"excel_upload":true}'),
       ('Enterprise', 5999, 10, 25, 100000, 250000, '{"broadcasts":true,"excel_upload":true,"api_access":true}')`
    );
  }

  // 2. Ensure Default Workspace (Tenant #1) exists for all existing data
  const [[{ tenantCount }]] = await conn.query('SELECT COUNT(*) AS tenantCount FROM tenants');
  if (tenantCount === 0) {
    const [[entPlan]] = await conn.query(`SELECT id FROM plans WHERE name='Enterprise' LIMIT 1`);
    await conn.query(
      `INSERT INTO tenants (id, name, slug, plan_id, status) VALUES (1, 'Default Workspace', 'default', ?, 'active')`,
      [entPlan?.id || null]
    );
  }

  // 3. Expand users.role enum to include super_admin & add tenant_id
  await conn.query(`ALTER TABLE users MODIFY COLUMN role ENUM('super_admin','admin','agent') NOT NULL DEFAULT 'agent'`);
  await addCol('users', 'tenant_id', 'INT NULL AFTER id');
  await addIndex('users', 'idx_users_tenant', 'tenant_id');
  await conn.query(`UPDATE users SET tenant_id=1 WHERE tenant_id IS NULL AND role != 'super_admin'`);

  // 4. Add tenant_id to all workspace tables (default 1 = zero loss for existing rows)
  await addCol('wa_numbers', 'tenant_id', 'INT NOT NULL DEFAULT 1 AFTER id');
  await addIndex('wa_numbers', 'idx_wa_numbers_tenant', 'tenant_id');

  await addCol('contacts', 'tenant_id', 'INT NOT NULL DEFAULT 1 AFTER id');
  await addIndex('contacts', 'idx_contacts_tenant', 'tenant_id, number_id');

  await addCol('conversations', 'tenant_id', 'INT NOT NULL DEFAULT 1 AFTER id');
  await addIndex('conversations', 'idx_conv_tenant', 'tenant_id, number_id');

  await addCol('messages', 'tenant_id', 'INT NOT NULL DEFAULT 1 AFTER id');
  await addIndex('messages', 'idx_msg_tenant_time', 'tenant_id, created_at');

  await addCol('webhook_logs', 'tenant_id', 'INT NULL AFTER id');
  await addIndex('webhook_logs', 'idx_log_tenant', 'tenant_id, id');

  await addCol('templates', 'tenant_id', 'INT NOT NULL DEFAULT 1 AFTER id');
  await addCol('templates', 'rejected_reason', 'VARCHAR(500) NULL');
  await addIndex('templates', 'idx_tpl_tenant', 'tenant_id, number_id');

  await addCol('tags', 'tenant_id', 'INT NOT NULL DEFAULT 1 AFTER id');
  await dropSingleUnique('tags', 'name');
  await addIndex('tags', 'uq_tag_tenant', 'tenant_id, name', true);

  await addCol('quick_replies', 'tenant_id', 'INT NOT NULL DEFAULT 1 AFTER id');
  await dropSingleUnique('quick_replies', 'shortcut');
  await addIndex('quick_replies', 'uq_qr_tenant', 'tenant_id, shortcut', true);

  await addCol('broadcasts', 'tenant_id', 'INT NOT NULL DEFAULT 1 AFTER id');
  await addIndex('broadcasts', 'idx_bc_tenant', 'tenant_id, number_id');

  // 5. Backfill child table tenant_id from wa_numbers to guarantee consistency
  await conn.query('UPDATE contacts c JOIN wa_numbers n ON n.id=c.number_id SET c.tenant_id=n.tenant_id WHERE c.tenant_id != n.tenant_id');
  await conn.query('UPDATE conversations cv JOIN wa_numbers n ON n.id=cv.number_id SET cv.tenant_id=n.tenant_id WHERE cv.tenant_id != n.tenant_id');
  await conn.query('UPDATE messages m JOIN wa_numbers n ON n.id=m.number_id SET m.tenant_id=n.tenant_id WHERE m.tenant_id != n.tenant_id');
  await conn.query('UPDATE templates t JOIN wa_numbers n ON n.id=t.number_id SET t.tenant_id=n.tenant_id WHERE t.tenant_id != n.tenant_id');
  await conn.query('UPDATE broadcasts b JOIN wa_numbers n ON n.id=b.number_id SET b.tenant_id=n.tenant_id WHERE b.tenant_id != n.tenant_id');

  // 6. Phase 3: White-label branding columns on tenants
  await addCol('tenants', 'brand_name', 'VARCHAR(120) NULL');
  await addCol('tenants', 'logo_url', 'VARCHAR(300) NULL');
  await addCol('tenants', 'brand_color', 'VARCHAR(20) NULL');

  // 7. Prepaid Wallet, GST & Category-Wise Pricing columns
  await addCol('plans', 'rate_marketing', 'DECIMAL(10,4) NOT NULL DEFAULT 0.9500');
  await addCol('plans', 'rate_utility', 'DECIMAL(10,4) NOT NULL DEFAULT 0.2000');
  await addCol('plans', 'rate_authentication', 'DECIMAL(10,4) NOT NULL DEFAULT 0.2000');
  await addCol('plans', 'rate_service', 'DECIMAL(10,4) NOT NULL DEFAULT 0.0000');

  await addCol('tenants', 'wallet_balance', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
  await addCol('tenants', 'contact_full_name', 'VARCHAR(120) NULL');
  await addCol('tenants', 'contact_mobile', 'VARCHAR(30) NULL');
  await addCol('tenants', 'contact_email', 'VARCHAR(150) NULL');
  await addCol('tenants', 'business_name', 'VARCHAR(160) NULL');
  await addCol('tenants', 'gstin', 'VARCHAR(30) NULL');
  await addCol('tenants', 'gst_doc_url', 'VARCHAR(300) NULL');
  await addCol('tenants', 'pan_number', 'VARCHAR(20) NULL');
  await addCol('tenants', 'pan_doc_url', 'VARCHAR(300) NULL');
  await addCol('tenants', 'business_address', 'TEXT NULL');
  await addCol('tenants', 'website', 'VARCHAR(255) NULL');
  await addCol('tenants', 'rate_marketing', 'DECIMAL(10,4) NULL');
  await addCol('tenants', 'rate_marketing_image', 'DECIMAL(10,4) NULL');
  await addCol('tenants', 'rate_marketing_video', 'DECIMAL(10,4) NULL');
  await addCol('tenants', 'rate_marketing_document', 'DECIMAL(10,4) NULL');
  await addCol('tenants', 'rate_utility', 'DECIMAL(10,4) NULL');
  await addCol('tenants', 'rate_authentication', 'DECIMAL(10,4) NULL');
  await addCol('tenants', 'rate_service', 'DECIMAL(10,4) NULL');

  await addCol('payments', 'purpose', "ENUM('wallet','plan','onboarding') NOT NULL DEFAULT 'wallet'");
  await conn.query("ALTER TABLE tenants MODIFY COLUMN status ENUM('active','trial','inactive','suspended') NOT NULL DEFAULT 'active'");
  await conn.query("ALTER TABLE payments MODIFY COLUMN purpose ENUM('wallet','plan','onboarding') NOT NULL DEFAULT 'wallet'");
  await addCol('payments', 'base_amount', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
  await addCol('payments', 'gst_percent', 'DECIMAL(5,2) NOT NULL DEFAULT 0.00');
  await addCol('payments', 'gst_amount', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
  await addCol('payments', 'total_amount', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
  await conn.query('UPDATE payments SET base_amount=amount, total_amount=amount WHERE total_amount=0 AND amount>0');

  await addCol('messages', 'category', 'VARCHAR(30) NULL');
  await addCol('messages', 'cost_charged', 'DECIMAL(10,4) NOT NULL DEFAULT 0.0000');
  await addCol('messages', 'meta_cost', 'DECIMAL(10,4) NOT NULL DEFAULT 0.0000');
  await addCol('messages', 'cost_refunded', 'TINYINT(1) NOT NULL DEFAULT 0');

  await addCol('broadcasts', 'category', 'VARCHAR(30) NULL');
  await addCol('broadcasts', 'unit_cost', 'DECIMAL(10,4) NOT NULL DEFAULT 0.0000');
  await addCol('broadcasts', 'unit_meta_cost', 'DECIMAL(10,4) NOT NULL DEFAULT 0.0000');

  await addCol('broadcast_recipients', 'cost_charged', 'DECIMAL(10,4) NOT NULL DEFAULT 0.0000');
  await addCol('broadcast_recipients', 'meta_cost', 'DECIMAL(10,4) NOT NULL DEFAULT 0.0000');
  await addCol('broadcast_recipients', 'cost_refunded', 'TINYINT(1) NOT NULL DEFAULT 0');

  // 8. Multi-step Onboarding Leads KYC + Verified flag + Funnel Step Tracking columns
  await addCol('onboarding_leads', 'tenant_id', 'INT NULL AFTER id');
  await addCol('onboarding_leads', 'mobile_verified', 'TINYINT(1) NOT NULL DEFAULT 0');
  await addCol('onboarding_leads', 'gstin', 'VARCHAR(30) NULL');
  await addCol('onboarding_leads', 'pan_number', 'VARCHAR(20) NULL');
  await addCol('onboarding_leads', 'business_address', 'TEXT NULL');
  await addCol('onboarding_leads', 'current_step', "VARCHAR(40) NOT NULL DEFAULT 'completed'");
  await addCol('onboarding_leads', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');
  await addIndex('onboarding_leads', 'idx_leads_step', 'current_step, id');
  await conn.query("ALTER TABLE onboarding_leads MODIFY COLUMN full_name VARCHAR(120) NOT NULL DEFAULT ''");
  await conn.query("ALTER TABLE onboarding_leads MODIFY COLUMN email VARCHAR(150) NOT NULL DEFAULT ''");
  await conn.query("ALTER TABLE onboarding_leads MODIFY COLUMN business_name VARCHAR(160) NOT NULL DEFAULT ''");

  // Seed default platform GST, Client Rates & WhatsApp/Meta Cost settings if missing
  const defaults = [
    ['company_name', 'FSR WhatsApp Sender'],
    ['company_gstin', ''],
    ['gst_percent', '18'],
    ['default_rate_marketing', '0.95'],
    ['default_rate_marketing_image', '1.05'],
    ['default_rate_marketing_video', '1.15'],
    ['default_rate_marketing_document', '1.10'],
    ['default_rate_utility', '0.20'],
    ['default_rate_authentication', '0.20'],
    ['default_rate_service', '0.00'],
    ['meta_rate_marketing', '0.78'],
    ['meta_rate_marketing_image', '0.78'],
    ['meta_rate_marketing_video', '0.78'],
    ['meta_rate_marketing_document', '0.78'],
    ['meta_rate_utility', '0.12'],
    ['meta_rate_authentication', '0.12'],
    ['meta_rate_service', '0.00'],
    ['onboarding_fee_enabled', '1'],
    ['onboarding_total_amount', '12000'],
    ['onboarding_setup_fee', '3500'],
  ];
  for (const [k, v] of defaults) {
    await conn.query('INSERT IGNORE INTO platform_settings (k, v) VALUES (?, ?)', [k, v]);
  }
  await conn.query(
    "UPDATE platform_settings SET v='FSR WhatsApp Sender' WHERE k='company_name' AND v IN ('FSR WhatsApp SaaS','FSR WhatsApp Cloud','FSR SaaS')"
  );

  console.log(`Database "${db}" ready (multi-tenant + wallet schema verified).`);
  await conn.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
