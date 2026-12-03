const express = require('express');
const crypto = require('crypto');
const pool = require('../db');
const { ensureConversation, publishMessage, preview } = require('../lib/conversations');

const router = express.Router();

// Meta verification handshake
router.get('/', (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  if (mode === 'subscribe' && token && token === process.env.WEBHOOK_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  res.sendStatus(403);
});

function signatureOk(raw, header) {
  const secrets = (process.env.META_APP_SECRET || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!secrets.length) return true; // secret set nahi hai to verify skip
  if (!header) return false;
  return secrets.some((s) => {
    const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', s).update(raw).digest('hex'));
    const got = Buffer.from(header);
    return expected.length === got.length && crypto.timingSafeEqual(expected, got);
  });
}

async function log(kind, ok, note, payload) {
  try {
    await pool.query('INSERT INTO webhook_logs (kind, ok, note, payload) VALUES (?,?,?,?)', [
      kind, ok ? 1 : 0, String(note).slice(0, 250), payload ? String(payload).slice(0, 20000) : null,
    ]);
  } catch (e) { console.error('log fail', e.message); }
}

function parseInbound(m) {
  const t = m.type;
  const out = { type: t, body: null, media_id: null, mime: null, filename: null, reply_to: m.context?.id || null };
  if (t === 'text') out.body = m.text?.body || '';
  else if (['image', 'video', 'audio', 'document', 'sticker'].includes(t)) {
    const x = m[t] || {};
    out.media_id = x.id; out.mime = x.mime_type || null; out.filename = x.filename || null; out.body = x.caption || null;
  } else if (t === 'location') {
    const l = m.location || {};
    out.body = `📍 ${[l.name, l.address].filter(Boolean).join(', ') || ''} (${l.latitude}, ${l.longitude})`.trim();
  } else if (t === 'interactive') {
    out.type = 'text';
    out.body = m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '[interactive]';
  } else if (t === 'button') {
    out.type = 'text'; out.body = m.button?.text || '[button]';
  } else if (t === 'contacts') {
    out.type = 'text'; out.body = '👤 Contact card shared';
  } else {
    out.type = 'text'; out.body = `[${t} message - supported nahi]`;
  }
  return out;
}

const ORDER = ['sending', 'sent', 'delivered', 'read'];

async function processPayload(body, io) {
  let msgs = 0, stats = 0, unknown = 0;
  for (const entry of body.entry || []) {
    for (const ch of entry.changes || []) {
      if (ch.field !== 'messages') continue;
      const v = ch.value || {};
      const pnid = v.metadata?.phone_number_id;
      const [[num]] = await pool.query('SELECT id FROM wa_numbers WHERE phone_number_id=?', [pnid]);
      if (!num) { unknown++; continue; }

      for (const m of v.messages || []) {
        if (m.type === 'reaction') continue;
        const prof = (v.contacts || []).find((c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id));
        const { conversationId } = await ensureConversation(num.id, {
          wa_id: m.from || null,
          bsuid: m.from_user_id || null,
          name: prof?.profile?.name || null,
        });
        const p = parseInbound(m);
        const at = new Date(Number(m.timestamp) * 1000);
        const [ins] = await pool.query(
          `INSERT IGNORE INTO messages (conversation_id, number_id, wamid, direction, type, body, media_id, mime, filename, reply_to_wamid, status, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [conversationId, num.id, m.id, 'in', p.type, p.body, p.media_id, p.mime, p.filename, p.reply_to, 'received', at]
        );
        if (!ins.affectedRows) continue; // duplicate delivery
        await pool.query(
          `UPDATE conversations SET last_message_text=?, last_message_at=?, last_inbound_at=?, unread_count=unread_count+1 WHERE id=?`,
          [preview(p), at, at, conversationId]
        );
        msgs++;
        if (p.type === 'text' && /^\s*(stop|unsubscribe|band karo)\s*$/i.test(p.body || '')) {
          await pool.query('UPDATE contacts SET opted_out=1 WHERE id=(SELECT contact_id FROM conversations WHERE id=?)', [conversationId]);
        }
        await publishMessage(io, ins.insertId);
      }

      for (const s of v.statuses || []) {
        const st = s.status; // sent | delivered | read | failed
        if (!['sent', 'delivered', 'read', 'failed'].includes(st)) continue;
        let result;
        if (st === 'failed') {
          const e = (s.errors || [])[0];
          const text = e ? `${e.code}: ${e.error_data?.details || e.message || e.title}` : 'Failed';
          [result] = await pool.query(`UPDATE messages SET status='failed', error_text=? WHERE wamid=?`, [text.slice(0, 480), s.id]);
        } else {
          const lower = ORDER.slice(0, ORDER.indexOf(st));
          [result] = await pool.query(
            `UPDATE messages SET status=? WHERE wamid=? AND status IN (${lower.map(() => '?').join(',')})`,
            [st, s.id, ...lower]
          );
        }
        const brStatus = st === 'failed' ? 'failed' : st;
        const brLower = st === 'failed' ? null : ['pending', 'sent', 'delivered', 'read'].slice(0, ['pending', 'sent', 'delivered', 'read'].indexOf(st));
        await pool.query(
          `UPDATE broadcast_recipients SET status=?${st === 'failed' ? ', error_text=?' : ''} WHERE wamid=?${brLower ? ` AND status IN (${brLower.map(() => '?').join(',')})` : ''}`,
          [brStatus, ...(st === 'failed' ? [((s.errors || [])[0]?.error_data?.details || (s.errors || [])[0]?.message || 'Failed').slice(0, 480)] : []), s.id, ...(brLower || [])]
        );
        if (result.affectedRows) {
          const [[row]] = await pool.query('SELECT id, conversation_id, status, error_text FROM messages WHERE wamid=?', [s.id]);
          if (row) io.emit('message:status', row);
          stats++;
        }
      }
    }
  }
  return { msgs, stats, unknown };
}

router.post('/', express.raw({ type: '*/*', limit: '5mb' }), async (req, res) => {
  const raw = req.body;
  if (!Buffer.isBuffer(raw) || !signatureOk(raw, req.headers['x-hub-signature-256'])) {
    await log('rejected', false, 'Signature match nahi hua (META_APP_SECRET check karo)', null);
    return res.sendStatus(401);
  }
  res.sendStatus(200); // Meta ko turant 200, processing baad me
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return log('error', false, 'Invalid JSON', null); }
  try {
    const r = await processPayload(body, req.app.get('io'));
    const note = `${r.msgs} msg, ${r.stats} status${r.unknown ? `, ${r.unknown} unknown number (wa_numbers me add nahi)` : ''}`;
    await log('event', !r.unknown, note, raw.toString('utf8'));
  } catch (e) {
    console.error('webhook error', e);
    await log('error', false, e.message, raw.toString('utf8'));
  }
});

module.exports = router;
