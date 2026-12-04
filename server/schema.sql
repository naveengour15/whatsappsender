CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin','agent') NOT NULL DEFAULT 'agent',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS wa_numbers (
  id INT AUTO_INCREMENT PRIMARY KEY,
  label VARCHAR(100) NOT NULL,
  display_phone VARCHAR(40) NULL,
  verified_name VARCHAR(150) NULL,
  phone_number_id VARCHAR(64) NOT NULL UNIQUE,
  waba_id VARCHAR(64) NOT NULL,
  access_token_enc TEXT NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  subscribed TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS contacts (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  CONSTRAINT fk_contact_number FOREIGN KEY (number_id) REFERENCES wa_numbers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS conversations (
  id INT AUTO_INCREMENT PRIMARY KEY,
  number_id INT NOT NULL,
  contact_id INT NOT NULL UNIQUE,
  last_message_text VARCHAR(255) NULL,
  last_message_at DATETIME(3) NULL,
  last_inbound_at DATETIME(3) NULL,
  unread_count INT NOT NULL DEFAULT 0,
  assigned_to INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_conv_list (number_id, last_message_at),
  CONSTRAINT fk_conv_number FOREIGN KEY (number_id) REFERENCES wa_numbers(id) ON DELETE CASCADE,
  CONSTRAINT fk_conv_contact FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS messages (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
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
  sent_by INT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_msg_conv (conversation_id, id),
  CONSTRAINT fk_msg_conv FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS webhook_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  kind VARCHAR(20) NOT NULL,
  ok TINYINT(1) NOT NULL DEFAULT 1,
  note VARCHAR(255) NULL,
  payload MEDIUMTEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_log_time (created_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS templates (
  id INT AUTO_INCREMENT PRIMARY KEY,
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
  synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tpl (number_id, name, language),
  CONSTRAINT fk_tpl_number FOREIGN KEY (number_id) REFERENCES wa_numbers(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tags (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(60) NOT NULL UNIQUE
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
  shortcut VARCHAR(40) NOT NULL UNIQUE,
  body TEXT NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS broadcasts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  number_id INT NOT NULL,
  name VARCHAR(150) NOT NULL,
  template_name VARCHAR(190) NOT NULL,
  language VARCHAR(16) NOT NULL,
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
  error_text VARCHAR(500) NULL,
  sent_at DATETIME NULL,
  INDEX idx_br_run (broadcast_id, status),
  INDEX idx_br_wamid (wamid),
  CONSTRAINT fk_br_bc FOREIGN KEY (broadcast_id) REFERENCES broadcasts(id) ON DELETE CASCADE
) ENGINE=InnoDB;
