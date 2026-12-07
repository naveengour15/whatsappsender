const pool = require('../db');

function normalizePhone(input) {
  let d = String(input || '').replace(/\D/g, '');
  d = d.replace(/^0+/, '');
  if (d.length === 10) d = (process.env.DEFAULT_COUNTRY_CODE || '91') + d;
  return d;
}

async function resolveTenantId(numberId, tenantId) {
  if (tenantId) return Number(tenantId);
  const [[n]] = await pool.query('SELECT tenant_id FROM wa_numbers WHERE id=?', [numberId]);
  return Number(n?.tenant_id || 1);
}

async function ensureConversation(numberId, { wa_id = null, bsuid = null, name = null, tenant_id = null }) {
  const ident = wa_id || bsuid;
  if (!ident) throw new Error('Contact identity missing');
  const tid = await resolveTenantId(numberId, tenant_id);
  const [r] = await pool.query(
    `INSERT INTO contacts (tenant_id, number_id, wa_id, bsuid, ident, name) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE name=COALESCE(VALUES(name), name), wa_id=COALESCE(VALUES(wa_id), wa_id),
       bsuid=COALESCE(VALUES(bsuid), bsuid), id=LAST_INSERT_ID(id)`,
    [tid, numberId, wa_id, bsuid, ident, name]
  );
  const contactId = r.insertId;
  await pool.query('INSERT IGNORE INTO conversations (tenant_id, number_id, contact_id) VALUES (?,?,?)', [tid, numberId, contactId]);
  const [[c]] = await pool.query('SELECT id FROM conversations WHERE contact_id=?', [contactId]);
  return { contactId, conversationId: c.id, tenantId: tid };
}

const CONV_SELECT = `SELECT cv.id, cv.tenant_id, cv.number_id, cv.last_message_text, cv.last_message_at, cv.last_inbound_at,
  cv.unread_count, cv.assigned_to, c.name, c.opted_out, c.wa_id, c.bsuid, c.ident
  FROM conversations cv JOIN contacts c ON c.id = cv.contact_id`;

async function getConversation(id, tenantId = null) {
  const sql = tenantId ? `${CONV_SELECT} WHERE cv.id=? AND cv.tenant_id=?` : `${CONV_SELECT} WHERE cv.id=?`;
  const [[row]] = await pool.query(sql, tenantId ? [id, tenantId] : [id]);
  return row || null;
}

function preview(m) {
  if (m.body) return m.body.slice(0, 120);
  const icons = { image: '📷 Photo', video: '🎥 Video', audio: '🎤 Audio', document: '📄 Document', sticker: 'Sticker' };
  return icons[m.type] || `[${m.type}]`;
}

async function publishMessage(io, messageId) {
  const [[message]] = await pool.query('SELECT * FROM messages WHERE id=?', [messageId]);
  if (!message) return;
  const conversation = await getConversation(message.conversation_id);
  io.to(`tenant:${message.tenant_id}`).emit('message:new', { message, conversation });
}

function renderTemplate(body, params) {
  return String(body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, i) => params[Number(i) - 1] ?? `{{${i}}}`);
}

module.exports = { renderTemplate, normalizePhone, ensureConversation, getConversation, publishMessage, preview, CONV_SELECT };
