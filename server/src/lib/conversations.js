const pool = require('../db');

function normalizePhone(input) {
  let d = String(input || '').replace(/\D/g, '');
  d = d.replace(/^0+/, '');
  if (d.length === 10) d = (process.env.DEFAULT_COUNTRY_CODE || '91') + d;
  return d;
}

async function ensureConversation(numberId, { wa_id = null, bsuid = null, name = null }) {
  const ident = wa_id || bsuid;
  if (!ident) throw new Error('Contact ki identity nahi mili');
  const [r] = await pool.query(
    `INSERT INTO contacts (number_id, wa_id, bsuid, ident, name) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE name=COALESCE(VALUES(name), name), wa_id=COALESCE(VALUES(wa_id), wa_id),
       bsuid=COALESCE(VALUES(bsuid), bsuid), id=LAST_INSERT_ID(id)`,
    [numberId, wa_id, bsuid, ident, name]
  );
  const contactId = r.insertId;
  await pool.query('INSERT IGNORE INTO conversations (number_id, contact_id) VALUES (?,?)', [numberId, contactId]);
  const [[c]] = await pool.query('SELECT id FROM conversations WHERE contact_id=?', [contactId]);
  return { contactId, conversationId: c.id };
}

const CONV_SELECT = `SELECT cv.id, cv.number_id, cv.last_message_text, cv.last_message_at, cv.last_inbound_at,
  cv.unread_count, cv.assigned_to, c.name, c.opted_out, c.wa_id, c.bsuid, c.ident
  FROM conversations cv JOIN contacts c ON c.id = cv.contact_id`;

async function getConversation(id) {
  const [[row]] = await pool.query(`${CONV_SELECT} WHERE cv.id=?`, [id]);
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
  io.emit('message:new', { message, conversation });
}

function renderTemplate(body, params) {
  return String(body || '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, i) => params[Number(i) - 1] ?? `{{${i}}}`);
}

module.exports = { renderTemplate, normalizePhone, ensureConversation, getConversation, publishMessage, preview, CONV_SELECT };
