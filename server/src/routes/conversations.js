const express = require('express');
const multer = require('multer');
const pool = require('../db');
const { requireAuth } = require('../lib/auth');
const wa = require('../lib/whatsapp');
const { normalizePhone, ensureConversation, getConversation, publishMessage, preview, renderTemplate, CONV_SELECT } = require('../lib/conversations');

const router = express.Router();
router.use(requireAuth);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } });

const windowOpen = (c) => !!c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < 24 * 3600 * 1000;

router.get('/', async (req, res) => {
  const { number_id, q, unread, mine } = req.query;
  if (!number_id) return res.status(400).json({ error: 'number_id chahiye' });
  const where = ['cv.number_id=?', 'cv.last_message_at IS NOT NULL']; const vals = [number_id];
  if (q) { where.push('(c.name LIKE ? OR c.ident LIKE ?)'); vals.push(`%${q}%`, `%${q}%`); }
  if (unread) where.push('cv.unread_count>0');
  if (mine) { where.push('cv.assigned_to=?'); vals.push(req.user.id); }
  const [rows] = await pool.query(
    `${CONV_SELECT} WHERE ${where.join(' AND ')} ORDER BY cv.last_message_at DESC LIMIT 300`, vals);
  res.json(rows);
});

router.post('/', async (req, res) => {
  const { number_id, phone, name } = req.body || {};
  const wa_id = normalizePhone(phone);
  if (!number_id || wa_id.length < 8) return res.status(400).json({ error: 'Sahi phone number daalo (country code ke saath)' });
  const { conversationId } = await ensureConversation(number_id, { wa_id, name: name || null });
  res.json(await getConversation(conversationId));
});

router.patch('/:id', async (req, res) => {
  const { assigned_to } = req.body || {};
  await pool.query('UPDATE conversations SET assigned_to=? WHERE id=?', [assigned_to || null, req.params.id]);
  res.json(await getConversation(req.params.id));
});

router.get('/:id/messages', async (req, res) => {
  const limit = 50;
  const before = Number(req.query.before) || 0;
  const [rows] = await pool.query(
    `SELECT m.*, q.body AS reply_body, q.type AS reply_type, q.direction AS reply_dir
     FROM messages m LEFT JOIN messages q ON q.wamid = m.reply_to_wamid AND q.conversation_id = m.conversation_id
     WHERE m.conversation_id=? ${before ? 'AND m.id<?' : ''} ORDER BY m.id DESC LIMIT ${limit + 1}`,
    before ? [req.params.id, before] : [req.params.id]);
  const has_more = rows.length > limit;
  res.json({ messages: rows.slice(0, limit).reverse(), has_more });
});

router.post('/:id/read', async (req, res) => {
  await pool.query('UPDATE conversations SET unread_count=0 WHERE id=?', [req.params.id]);
  res.json({ ok: true });
});

async function deliver(req, res, conv, { type, body, mime, filename, send, uploadFirst, replyTo }) {
  const num = await wa.getNumber(conv.number_id);
  if (!num || !num.is_active) return res.status(400).json({ error: 'Ye number active nahi hai' });
  if (!conv.wa_id) return res.status(400).json({ error: 'Is contact ka phone number nahi hai (sirf username mila), reply nahi ja sakta' });

  const now = new Date();
  const [ins] = await pool.query(
    `INSERT INTO messages (conversation_id, number_id, direction, type, body, mime, filename, reply_to_wamid, status, sent_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [conv.id, conv.number_id, 'out', type, body, mime || null, filename || null, replyTo || null, 'sending', req.user.id, now]);
  const id = ins.insertId;
  try {
    let mediaId = null;
    if (uploadFirst) mediaId = await uploadFirst(num);
    const r = await send(num, mediaId);
    await pool.query(`UPDATE messages SET wamid=?, media_id=?, status='sent' WHERE id=?`, [r.messages?.[0]?.id || null, mediaId, id]);
  } catch (e) {
    await pool.query(`UPDATE messages SET status='failed', error_text=? WHERE id=?`, [String(e.message).slice(0, 480), id]);
  }
  await pool.query('UPDATE conversations SET last_message_text=?, last_message_at=? WHERE id=?', [preview({ body, type }), now, conv.id]);
  await publishMessage(req.app.get('io'), id);
  const [[row]] = await pool.query('SELECT * FROM messages WHERE id=?', [id]);
  res.json(row);
}

async function replyWamid(convId, messageId) {
  if (!messageId) return null;
  const [[m]] = await pool.query('SELECT wamid FROM messages WHERE id=? AND conversation_id=?', [messageId, convId]);
  return m?.wamid || null;
}

router.post('/:id/messages', upload.single('file'), async (req, res) => {
  const conv = await getConversation(req.params.id);
  if (!conv) return res.status(404).json({ error: 'Conversation nahi mili' });
  if (!windowOpen(conv)) {
    return res.status(409).json({ code: 'WINDOW_CLOSED', error: '24 ghante ki window band hai. Template bhejna padega.' });
  }
  const text = String(req.body.text || '').trim();
  const file = req.file;
  if (!text && !file) return res.status(400).json({ error: 'Message ya file chahiye' });
  const replyTo = await replyWamid(conv.id, req.body.reply_to);

  if (!file) {
    return deliver(req, res, conv, { type: 'text', body: text, replyTo, send: (n) => wa.sendText(n, conv.wa_id, text, replyTo) });
  }
  const mime = file.mimetype || 'application/octet-stream';
  const kind = wa.mediaKind(mime);
  const filename = Buffer.from(file.originalname, 'latin1').toString('utf8');
  return deliver(req, res, conv, {
    type: kind, body: text || null, mime, filename, replyTo,
    uploadFirst: (n) => wa.uploadMedia(n, file.buffer, mime, filename),
    send: (n, mediaId) => wa.sendMedia(n, conv.wa_id, { mediaId, kind, caption: text, filename, replyTo }),
  });
});

// Saved template (templates table) se bhejna; 24 ghante window ki zarurat nahi
router.post('/:id/template', async (req, res) => {
  const conv = await getConversation(req.params.id);
  if (!conv) return res.status(404).json({ error: 'Conversation nahi mili' });
  const { template_id, params, header_media_url } = req.body || {};
  const [[t]] = await pool.query('SELECT * FROM templates WHERE id=? AND number_id=?', [template_id, conv.number_id]);
  if (!t) return res.status(404).json({ error: 'Template nahi mila, Templates page se sync karo' });
  if (t.status !== 'APPROVED') return res.status(400).json({ error: `Template approved nahi hai (${t.status})` });
  const list = Array.isArray(params) ? params.map(String) : [];
  if (list.length < t.var_count || list.slice(0, t.var_count).some((x) => !x.trim())) {
    return res.status(400).json({ error: `Is template me ${t.var_count} variable bharne hain` });
  }
  const fmt = ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format) ? t.header_format : null;
  if (fmt && !header_media_url) return res.status(400).json({ error: `Header requires a ${fmt.toLowerCase()} upload or public URL.` });
  const shown = renderTemplate(t.body_text, list);
  const isMetaMedia = fmt && String(header_media_url).startsWith('media:');
  const mediaParts = isMetaMedia ? String(header_media_url).slice(6).split('|') : [];
  return deliver(req, res, conv, {
    type: isMetaMedia ? fmt.toLowerCase() : 'text',
    body: shown,
    filename: isMetaMedia ? mediaParts[1] || null : null,
    uploadFirst: isMetaMedia ? async () => mediaParts[0] : null,
    send: (n) => wa.sendTemplate(n, conv.wa_id, t.name, t.language, list.slice(0, t.var_count), fmt ? header_media_url : null, fmt),
  });
});

module.exports = router;
