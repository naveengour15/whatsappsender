CREATE TABLE IF NOT EXISTS platform_settings (
  k VARCHAR(64) PRIMARY KEY,
  v TEXT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS plans (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  price_monthly INT NOT NULL DEFAULT 0,
  max_numbers INT NOT NULL DEFAULT 1,
  max_agents INT NOT NULL DEFAULT 2,
  max_contacts INT NOT NULL DEFAULT 2000,
  monthly_messages INT NOT NULL DEFAULT 5000,
  rate_marketing DECIMAL(10,4) NOT NULL DEFAULT 0.9500,
  rate_utility DECIMAL(10,4) NOT NULL DEFAULT 0.2000,
  rate_authentication DECIMAL(10,4) NOT NULL DEFAULT 0.2000,
  rate_service DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
  features_json TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tenants (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  slug VARCHAR(80) NOT NULL UNIQUE,
  plan_id INT NULL,
  status ENUM('active','trial','inactive','suspended') NOT NULL DEFAULT 'active',
  expires_at DATETIME NULL,
  wallet_balance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  contact_full_name VARCHAR(120) NULL,
  contact_mobile VARCHAR(30) NULL,
  contact_email VARCHAR(150) NULL,
  business_name VARCHAR(160) NULL,
  gstin VARCHAR(30) NULL,
  gst_doc_url VARCHAR(300) NULL,
  pan_number VARCHAR(20) NULL,
  pan_doc_url VARCHAR(300) NULL,
  business_address TEXT NULL,
  website VARCHAR(255) NULL,
  max_numbers INT NULL,
  max_agents INT NULL,
  max_contacts INT NULL,
  monthly_messages INT NULL,
  rate_marketing DECIMAL(10,4) NULL,
  rate_marketing_image DECIMAL(10,4) NULL,
  rate_marketing_video DECIMAL(10,4) NULL,
  rate_marketing_document DECIMAL(10,4) NULL,
  rate_utility DECIMAL(10,4) NULL,
  rate_authentication DECIMAL(10,4) NULL,
  rate_service DECIMAL(10,4) NULL,
  brand_name VARCHAR(120) NULL,
  logo_url VARCHAR(300) NULL,
  brand_color VARCHAR(20) NULL,
  notes TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_tenant_plan FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS payments (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL,
  purpose ENUM('wallet','plan','onboarding') NOT NULL DEFAULT 'wallet',
  plan_id INT NULL,
  plan_name VARCHAR(80) NULL,
  base_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  gst_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  gst_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  amount INT NOT NULL DEFAULT 0,
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  method ENUM('razorpay','manual') NOT NULL DEFAULT 'manual',
  status ENUM('created','paid','failed') NOT NULL DEFAULT 'paid',
  period_days INT NOT NULL DEFAULT 30,
  razorpay_order_id VARCHAR(100) NULL,
  razorpay_payment_id VARCHAR(100) NULL,
  notes VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  paid_at DATETIME NULL,
  INDEX idx_pay_tenant (tenant_id, id),
  INDEX idx_pay_order (razorpay_order_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL,
  type ENUM('credit','debit','refund','adjust') NOT NULL,
  category VARCHAR(30) NULL,
  amount DECIMAL(12,2) NOT NULL,
  balance_after DECIMAL(12,2) NOT NULL,
  ref_type VARCHAR(30) NULL,
  ref_id VARCHAR(190) NULL,
  note VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_wtx_tenant (tenant_id, id),
  INDEX idx_wtx_ref (ref_type, ref_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NULL,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('super_admin','admin','agent') NOT NULL DEFAULT 'agent',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_users_tenant (tenant_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wa_numbers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT 1,
  label VARCHAR(100) NOT NULL,
  display_phone VARCHAR(40) NULL,
  verified_name VARCHAR(150) NULL,
  phone_number_id VARCHAR(64) NOT NULL UNIQUE,
  waba_id VARCHAR(64) NOT NULL,
  access_token_enc TEXT NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  subscribed TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_wa_numbers_tenant (tenant_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS contacts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT 1,
  number_id INT NOT NULL,
  wa_id VARCHAR(32) NULL,
  bsuid VARCHAR(100) NULL,
  ident VARCHAR(100) NOT NULL,
  name VARCHAR(150) NULL,
  email VARCHAR(150) NULL,
  notes TEXT NULL,
  opted_out TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_contact (number_id, ident),
  INDEX idx_contacts_tenant (tenant_id, number_id),
  CONSTRAINT fk_contact_number FOREIGN KEY (number_id) REFERENCES wa_numbers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS conversations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT 1,
  number_id INT NOT NULL,
  contact_id INT NOT NULL UNIQUE,
  last_message_text VARCHAR(255) NULL,
  last_message_at DATETIME(3) NULL,
  last_inbound_at DATETIME(3) NULL,
  unread_count INT NOT NULL DEFAULT 0,
  assigned_to INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_conv_list (number_id, last_message_at),
  INDEX idx_conv_tenant (tenant_id, number_id),
  CONSTRAINT fk_conv_number FOREIGN KEY (number_id) REFERENCES wa_numbers(id) ON DELETE CASCADE,
  CONSTRAINT fk_conv_contact FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS messages (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT 1,
  conversation_id INT NOT NULL,
  number_id INT NOT NULL,
  wamid VARCHAR(190) NULL UNIQUE,
  direction ENUM('in','out') NOT NULL,
  type VARCHAR(20) NOT NULL DEFAULT 'text',
  body TEXT NULL,
  media_id VARCHAR(190) NULL,
  mime VARCHAR(100) NULL,
  filename VARCHAR(255) NULL,
  status ENUM('received','sending','sent','delivered','read','failed') NOT NULL DEFAULT 'received',
  error_text VARCHAR(500) NULL,
  reply_to_wamid VARCHAR(190) NULL,
  category VARCHAR(30) NULL,
  cost_charged DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
  meta_cost DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
  cost_refunded TINYINT(1) NOT NULL DEFAULT 0,
  sent_by INT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_msg_conv (conversation_id, id),
  INDEX idx_msg_tenant_time (tenant_id, created_at),
  CONSTRAINT fk_msg_conv FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS webhook_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NULL,
  kind VARCHAR(20) NOT NULL,
  ok TINYINT(1) NOT NULL DEFAULT 1,
  note VARCHAR(255) NULL,
  payload MEDIUMTEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_log_time (created_at),
  INDEX idx_log_tenant (tenant_id, id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS templates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT 1,
  number_id INT NOT NULL,
  meta_id VARCHAR(64) NULL,
  name VARCHAR(190) NOT NULL,
  language VARCHAR(16) NOT NULL,
  category VARCHAR(30) NULL,
  status VARCHAR(30) NULL,
  body_text TEXT NULL,
  var_count INT NOT NULL DEFAULT 0,
  header_format VARCHAR(20) NULL,
  header_text VARCHAR(300) NULL,
  footer_text VARCHAR(100) NULL,
  buttons_json TEXT NULL,
  rejected_reason VARCHAR(500) NULL,
  synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tpl (number_id, name, language),
  INDEX idx_tpl_tenant (tenant_id, number_id),
  CONSTRAINT fk_tpl_number FOREIGN KEY (number_id) REFERENCES wa_numbers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tags (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT 1,
  name VARCHAR(60) NOT NULL,
  UNIQUE KEY uq_tag_tenant (tenant_id, name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS contact_tags (
  contact_id INT NOT NULL,
  tag_id INT NOT NULL,
  PRIMARY KEY (contact_id, tag_id),
  CONSTRAINT fk_ct_contact FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
  CONSTRAINT fk_ct_tag FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS quick_replies (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT 1,
  shortcut VARCHAR(40) NOT NULL,
  body TEXT NOT NULL,
  UNIQUE KEY uq_qr_tenant (tenant_id, shortcut)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS broadcasts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NOT NULL DEFAULT 1,
  number_id INT NOT NULL,
  name VARCHAR(150) NOT NULL,
  template_name VARCHAR(190) NOT NULL,
  language VARCHAR(16) NOT NULL,
  category VARCHAR(30) NULL,
  unit_cost DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
  unit_meta_cost DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
  body_text TEXT NULL,
  header_media_url VARCHAR(500) NULL,
  status ENUM('scheduled','running','paused','done','cancelled') NOT NULL DEFAULT 'running',
  batch_size INT NOT NULL DEFAULT 50,
  batch_delay_sec INT NOT NULL DEFAULT 15,
  msg_delay_ms INT NOT NULL DEFAULT 300,
  total_batches INT NOT NULL DEFAULT 1,
  batches_completed INT NOT NULL DEFAULT 0,
  next_batch_at DATETIME NULL,
  source_type VARCHAR(20) NOT NULL DEFAULT 'contacts',
  source_filename VARCHAR(255) NULL,
  scheduled_at DATETIME NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  finished_at DATETIME NULL,
  INDEX idx_bc_tenant (tenant_id, number_id),
  CONSTRAINT fk_bc_number FOREIGN KEY (number_id) REFERENCES wa_numbers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS broadcast_recipients (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  broadcast_id INT NOT NULL,
  contact_id INT NULL,
  phone VARCHAR(32) NOT NULL,
  name VARCHAR(150) NULL,
  params_json TEXT NULL,
  batch_no INT NOT NULL DEFAULT 1,
  status ENUM('pending','sent','delivered','read','failed') NOT NULL DEFAULT 'pending',
  wamid VARCHAR(190) NULL,
  cost_charged DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
  meta_cost DECIMAL(10,4) NOT NULL DEFAULT 0.0000,
  cost_refunded TINYINT(1) NOT NULL DEFAULT 0,
  error_text VARCHAR(500) NULL,
  sent_at DATETIME NULL,
  INDEX idx_br_run (broadcast_id, status),
  INDEX idx_br_wamid (wamid),
  CONSTRAINT fk_br_bc FOREIGN KEY (broadcast_id) REFERENCES broadcasts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS onboarding_leads (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tenant_id INT NULL,
  full_name VARCHAR(120) NOT NULL DEFAULT '',
  mobile VARCHAR(30) NOT NULL,
  mobile_verified TINYINT(1) NOT NULL DEFAULT 0,
  email VARCHAR(150) NOT NULL DEFAULT '',
  business_name VARCHAR(160) NOT NULL DEFAULT '',
  industry VARCHAR(80) NULL,
  gstin VARCHAR(30) NULL,
  pan_number VARCHAR(20) NULL,
  business_address TEXT NULL,
  website VARCHAR(255) NULL,
  monthly_volume VARCHAR(60) NULL,
  message TEXT NULL,
  current_step VARCHAR(40) NOT NULL DEFAULT 'otp_sent',
  status ENUM('new','contacted','onboarded','closed') NOT NULL DEFAULT 'new',
  admin_notes VARCHAR(500) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_leads_status (status, id),
  INDEX idx_leads_step (current_step, id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS onboarding_otps (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  phone VARCHAR(30) NOT NULL,
  code_hash VARCHAR(128) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  verified_at DATETIME NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_otp_phone (phone, id)
) ENGINE=InnoDB;
