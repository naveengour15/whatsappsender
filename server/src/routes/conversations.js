const express = require('express');
const multer = require('multer');
const pool = require('../db');
const { requireAuth, requireTenant } = require('../lib/auth');
const { assertNumberOwned } = require('../lib/tenant');
const { getRateForCategory, getWalletBalance, debitWallet, creditWallet } = require('../lib/wallet');
const wa = require('../lib/whatsapp');
const { normalizePhone, ensureConversation, getConversation, publishMessage, preview, renderTemplate, CONV_SELECT } = require('../lib/conversations');

const router = express.Router();
router.use(requireAuth, requireTenant);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } });

const windowOpen = (c) => !!c.last_inbound_at && Date.now() - new Date(c.last_inbound_at).getTime() < 24 * 3600 * 1000;

router.get('/', async (req, res, next) => {
  try {
    const { number_id, q, unread, mine } = req.query;
    if (!number_id) return res.status(400).json({ error: 'number_id is required.' });
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });
    const where = ['cv.tenant_id=?', 'cv.number_id=?', 'cv.last_message_at IS NOT NULL'];
    const vals = [req.tenantId, number_id];
    if (q) { where.push('(c.name LIKE ? OR c.ident LIKE ?)'); vals.push(`%${q}%`, `%${q}%`); }
    if (unread) where.push('cv.unread_count>0');
    if (mine) { where.push('cv.assigned_to=?'); vals.push(req.user.id); }
    const [rows] = await pool.query(
      `${CONV_SELECT} WHERE ${where.join(' AND ')} ORDER BY cv.last_message_at DESC LIMIT 300`,
      vals
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/', async (req, res, next) => {
  try {
    const { number_id, phone, name } = req.body || {};
    const wa_id = normalizePhone(phone);
    if (!number_id || wa_id.length < 8) return res.status(400).json({ error: 'Enter a valid phone number (with country code).' });
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });
    const { conversationId } = await ensureConversation(number_id, { wa_id, name: name || null, tenant_id: req.tenantId });
    res.json(await getConversation(conversationId, req.tenantId));
  } catch (e) { next(e); }
});

// Quick Send: send an approved template 1-by-1 to one or multiple comma/newline-separated phone numbers
router.post('/quick-send', async (req, res, next) => {
  try {
    const { number_id, phones, country_code = '91', contact_name, template_id, params, header_media_url } = req.body || {};
    if (!number_id) return res.status(400).json({ error: 'Please select a WhatsApp number.' });
    const num = await wa.getNumber(number_id);
    if (!num || Number(num.tenant_id) !== req.tenantId || !num.is_active) {
      return res.status(400).json({ error: 'Selected WhatsApp number is not active.' });
    }

    const [[t]] = await pool.query(
      'SELECT * FROM templates WHERE id=? AND number_id=? AND tenant_id=?',
      [template_id, number_id, req.tenantId]
    );
    if (!t) return res.status(404).json({ error: 'Template not found. Sync templates first.' });
    if (t.status !== 'APPROVED') return res.status(400).json({ error: `Template is not approved (${t.status}).` });

    const cleanParams = (Array.isArray(params) ? params.map(String) : []).slice(0, t.var_count);
    if (cleanParams.length < t.var_count || cleanParams.some((x) => !x.trim())) {
      return res.status(400).json({ error: `This template requires ${t.var_count} variable(s).` });
    }
    const fmt = ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format) ? t.header_format : null;
    if (fmt && !header_media_url) {
      return res.status(400).json({ error: `Header requires a ${fmt.toLowerCase()} upload or public URL.` });
    }

    const cc = String(country_code || '91').replace(/\D+/g, '') || '91';
    const rawList = Array.isArray(phones) ? phones : String(phones || '').split(/[\n,;]+/);
    const seen = new Set();
    const cleanPhones = [];
    for (const item of rawList) {
      let digits = normalizePhone(item);
      if (!digits) continue;
      if (digits.length === 10 && cc) digits = `${cc}${digits}`;
      if (digits.length < 10 || digits.length > 15) continue;
      if (!seen.has(digits)) {
        seen.add(digits);
        cleanPhones.push(digits);
      }
    }
    if (!cleanPhones.length) {
      return res.status(400).json({ error: 'Please enter at least one valid phone number.' });
    }
    if (cleanPhones.length > 50) {
      return res.status(400).json({ error: 'Quick Send supports up to 50 numbers at once. Use Broadcasts for larger lists.' });
    }

    const io = req.app.get('io');
    const { category: cat, rate, metaCost } = await getRateForCategory(req.tenantId, t.category || 'MARKETING', fmt);
    const shown = renderTemplate(t.body_text, cleanParams);
    const isMetaMedia = fmt && String(header_media_url).startsWith('media:');
    const mediaParts = isMetaMedia ? String(header_media_url).slice(6).split('|') : [];
    const mediaId = isMetaMedia ? mediaParts[0] : null;
    const filename = isMetaMedia ? mediaParts[1] || null : null;
    const msgType = isMetaMedia ? fmt.toLowerCase() : 'text';

    const results = [];
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let totalCharged = 0;
    let stoppedLowBalance = false;

    for (let i = 0; i < cleanPhones.length; i++) {
      const wa_id = cleanPhones[i];
      if (stoppedLowBalance) {
        skipped++;
        results.push({ phone: wa_id, status: 'skipped', error: 'Insufficient wallet balance.' });
        continue;
      }

      const { conversationId } = await ensureConversation(number_id, {
        wa_id,
        name: cleanPhones.length === 1 && contact_name ? String(contact_name).trim() : null,
        tenant_id: req.tenantId,
      });

      let charged = 0;
      if (rate > 0) {
        const deb = await debitWallet(req.tenantId, {
          amount: rate,
          category: cat,
          refType: 'conversation',
          refId: String(conversationId),
          note: `Quick Send (${cat}) to +${wa_id}`,
          io,
        });
        if (!deb.ok) {
          stoppedLowBalance = true;
          skipped++;
          results.push({ phone: wa_id, conversation_id: conversationId, status: 'skipped', error: deb.error });
          continue;
        }
        charged = deb.charged;
      }

      const now = new Date();
      const [ins] = await pool.query(
        `INSERT INTO messages (tenant_id, conversation_id, number_id, direction, type, body, filename, media_id, category, cost_charged, meta_cost, cost_refunded, status, sent_by, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [req.tenantId, conversationId, number_id, 'out', msgType, shown, filename, mediaId, cat, charged, metaCost, 0, 'sending', req.user.id, now]
      );
      const msgId = ins.insertId;

      try {
        const r = await wa.sendTemplate(num, wa_id, t.name, t.language, cleanParams, fmt ? header_media_url : null, fmt);
        const wamid = r.messages?.[0]?.id || null;
        await pool.query(`UPDATE messages SET wamid=?, status='sent' WHERE id=?`, [wamid, msgId]);
        await pool.query('UPDATE conversations SET last_message_text=?, last_message_at=? WHERE id=?', [preview({ body: shown, type: msgType }), now, conversationId]);
        await publishMessage(io, msgId);
        sent++;
        totalCharged = Number((totalCharged + charged).toFixed(2));
        results.push({ phone: wa_id, conversation_id: conversationId, wamid, status: 'sent', charged });
      } catch (e) {
        if (charged > 0) {
          await creditWallet(req.tenantId, {
            amount: charged,
            type: 'refund',
            category: cat,
            refType: 'message',
            refId: String(msgId),
            note: `Auto-refund (${cat}): ${String(e.message || 'Send failed').slice(0, 140)}`,
            io,
          });
        }
        await pool.query(`UPDATE messages SET status='failed', cost_refunded=?, error_text=? WHERE id=?`, [charged > 0 ? 1 : 0, String(e.message).slice(0, 480), msgId]);
        await pool.query('UPDATE conversations SET last_message_text=?, last_message_at=? WHERE id=?', [preview({ body: shown, type: msgType }), now, conversationId]);
        await publishMessage(io, msgId);
        failed++;
        results.push({ phone: wa_id, conversation_id: conversationId, status: 'failed', error: e.message, refunded: charged > 0 });
      }

      if (i < cleanPhones.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }

    const wallet_balance = await getWalletBalance(req.tenantId);
    res.json({ ok: true, sent, failed, skipped, total_charged: totalCharged, wallet_balance, results });
  } catch (e) { next(e); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const { assigned_to } = req.body || {};
    if (assigned_to) {
      const [[u]] = await pool.query('SELECT id FROM users WHERE id=? AND tenant_id=?', [assigned_to, req.tenantId]);
      if (!u) return res.status(400).json({ error: 'Invalid assignee.' });
    }
    const [r] = await pool.query(
      'UPDATE conversations SET assigned_to=? WHERE id=? AND tenant_id=?',
      [assigned_to || null, req.params.id, req.tenantId]
    );
    if (!r.affectedRows) return res.status(404).json({ error: 'Conversation not found.' });
    res.json(await getConversation(req.params.id, req.tenantId));
  } catch (e) { next(e); }
});

router.get('/:id/messages', async (req, res, next) => {
  try {
    const conv = await getConversation(req.params.id, req.tenantId);
    if (!conv) return res.status(404).json({ error: 'Conversation not found.' });
    const limit = 50;
    const before = Number(req.query.before) || 0;
    const [rows] = await pool.query(
      `SELECT m.*, q.body AS reply_body, q.type AS reply_type, q.direction AS reply_dir
       FROM messages m LEFT JOIN messages q ON q.wamid = m.reply_to_wamid AND q.conversation_id = m.conversation_id
       WHERE m.conversation_id=? AND m.tenant_id=? ${before ? 'AND m.id<?' : ''} ORDER BY m.id DESC LIMIT ${limit + 1}`,
      before ? [conv.id, req.tenantId, before] : [conv.id, req.tenantId]
    );
    const has_more = rows.length > limit;
    res.json({ messages: rows.slice(0, limit).reverse(), has_more });
  } catch (e) { next(e); }
});

router.post('/:id/read', async (req, res, next) => {
  try {
    await pool.query('UPDATE conversations SET unread_count=0 WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

async function deliver(req, res, conv, { type, body, mime, filename, send, uploadFirst, replyTo, category = 'SERVICE', headerFormat = null }) {
  const num = await wa.getNumber(conv.number_id);
  if (!num || Number(num.tenant_id) !== req.tenantId || !num.is_active) {
    return res.status(400).json({ error: 'This WhatsApp number is not active.' });
  }
  if (!conv.wa_id) return res.status(400).json({ error: 'Contact has no phone number (username only), cannot reply.' });

  // Atomic wallet debit before sending (₹0 for free SERVICE replies unless configured)
  const io = req.app.get('io');
  const { category: cat, rate, metaCost } = await getRateForCategory(req.tenantId, category, headerFormat);
  let charged = 0;
  if (rate > 0) {
    const deb = await debitWallet(req.tenantId, {
      amount: rate,
      category: cat,
      refType: 'conversation',
      refId: String(conv.id),
      note: `${cat} message to +${conv.wa_id}`,
      io,
    });
    if (!deb.ok) return res.status(402).json({ code: deb.code, error: deb.error });
    charged = deb.charged;
  }

  const now = new Date();
  const [ins] = await pool.query(
    `INSERT INTO messages (tenant_id, conversation_id, number_id, direction, type, body, mime, filename, reply_to_wamid, category, cost_charged, meta_cost, cost_refunded, status, sent_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [req.tenantId, conv.id, conv.number_id, 'out', type, body, mime || null, filename || null, replyTo || null, cat, charged, metaCost, 0, 'sending', req.user.id, now]
  );
  const id = ins.insertId;
  try {
    let mediaId = null;
    if (uploadFirst) mediaId = await uploadFirst(num);
    const r = await send(num, mediaId);
    await pool.query(`UPDATE messages SET wamid=?, media_id=?, status='sent' WHERE id=?`, [r.messages?.[0]?.id || null, mediaId, id]);
  } catch (e) {
    // Immediate send error -> refund wallet right away
    if (charged > 0) {
      await creditWallet(req.tenantId, {
        amount: charged,
        type: 'refund',
        category: cat,
        refType: 'message',
        refId: String(id),
        note: `Auto-refund (${cat}): ${String(e.message || 'Send failed').slice(0, 140)}`,
        io,
      });
    }
    await pool.query(`UPDATE messages SET status='failed', cost_refunded=?, error_text=? WHERE id=?`, [charged > 0 ? 1 : 0, String(e.message).slice(0, 480), id]);
  }
  await pool.query('UPDATE conversations SET last_message_text=?, last_message_at=? WHERE id=?', [preview({ body, type }), now, conv.id]);
  await publishMessage(io, id);
  const [[row]] = await pool.query('SELECT * FROM messages WHERE id=?', [id]);
  res.json(row);
}

async function replyWamid(convId, messageId, tenantId) {
  if (!messageId) return null;
  const [[m]] = await pool.query('SELECT wamid FROM messages WHERE id=? AND conversation_id=? AND tenant_id=?', [messageId, convId, tenantId]);
  return m?.wamid || null;
}

router.post('/:id/messages', upload.single('file'), async (req, res, next) => {
  try {
    const conv = await getConversation(req.params.id, req.tenantId);
    if (!conv) return res.status(404).json({ error: 'Conversation not found.' });
    if (!windowOpen(conv)) {
      return res.status(409).json({ code: 'WINDOW_CLOSED', error: '24-hour customer reply window is closed. Please send an approved template.' });
    }
    const text = String(req.body.text || '').trim();
    const file = req.file;
    if (!text && !file) return res.status(400).json({ error: 'Message text or attachment is required.' });
    const replyTo = await replyWamid(conv.id, req.body.reply_to, req.tenantId);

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
  } catch (e) { next(e); }
});

router.post('/:id/template', async (req, res, next) => {
  try {
    const conv = await getConversation(req.params.id, req.tenantId);
    if (!conv) return res.status(404).json({ error: 'Conversation not found.' });
    const { template_id, params, header_media_url } = req.body || {};
    const [[t]] = await pool.query('SELECT * FROM templates WHERE id=? AND number_id=? AND tenant_id=?', [template_id, conv.number_id, req.tenantId]);
    if (!t) return res.status(404).json({ error: 'Template not found. Sync templates from the Templates page.' });
    if (t.status !== 'APPROVED') return res.status(400).json({ error: `Template is not approved (${t.status}).` });
    const list = Array.isArray(params) ? params.map(String) : [];
    if (list.length < t.var_count || list.slice(0, t.var_count).some((x) => !x.trim())) {
      return res.status(400).json({ error: `This template requires ${t.var_count} variable(s).` });
    }
    const fmt = ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format) ? t.header_format : null;
    if (fmt && !header_media_url) return res.status(400).json({ error: `Header requires a ${fmt.toLowerCase()} upload or public URL.` });
    const shown = renderTemplate(t.body_text, list);
    const isMetaMedia = fmt && String(header_media_url).startsWith('media:');
    const mediaParts = isMetaMedia ? String(header_media_url).slice(6).split('|') : [];
    return deliver(req, res, conv, {
      type: isMetaMedia ? fmt.toLowerCase() : 'text',
      body: shown,
      category: t.category || 'MARKETING',
      headerFormat: fmt,
      filename: isMetaMedia ? mediaParts[1] || null : null,
      uploadFirst: isMetaMedia ? async () => mediaParts[0] : null,
      send: (n) => wa.sendTemplate(n, conv.wa_id, t.name, t.language, list.slice(0, t.var_count), fmt ? header_media_url : null, fmt),
    });
  } catch (e) { next(e); }
});

module.exports = router;
