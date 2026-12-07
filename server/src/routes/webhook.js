const express = require('express');
const crypto = require('crypto');
const pool = require('../db');
const { ensureConversation, publishMessage, preview } = require('../lib/conversations');
const { refundFailedWamid } = require('../lib/wallet');
const { verifyHandshakeToken, verifyWebhookSignature } = require('../lib/webhookConfig');

const router = express.Router();

// Meta verification handshake (supports both /webhook and /webhook/:tenantId)
async function handleHandshake(req, res) {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query;
  const tenantId = req.params.tenantId ? Number(req.params.tenantId) : null;
  if (mode === 'subscribe' && token && (await verifyHandshakeToken(token, tenantId))) {
    return res.status(200).send(challenge);
  }
  res.sendStatus(403);
}
router.get('/', handleHandshake);
router.get('/:tenantId', handleHandshake);

async function log(tenantId, kind, ok, note, payload) {
  try {
    await pool.query('INSERT INTO webhook_logs (tenant_id, kind, ok, note, payload) VALUES (?,?,?,?,?)', [
      tenantId || null, kind, ok ? 1 : 0, String(note).slice(0, 250), payload ? String(payload).slice(0, 20000) : null,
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
    out.type = 'text'; out.body = `[${t} message - not supported]`;
  }
  return out;
}

const ORDER = ['sending', 'sent', 'delivered', 'read'];

async function processPayload(body, io) {
  let msgs = 0, stats = 0, unknown = 0;
  let lastTenantId = null;

  for (const entry of body.entry || []) {
    for (const ch of entry.changes || []) {
      // Automatic Template Approval / Rejection / Category Update sync from Meta Webhook!
      if (ch.field === 'message_template_status_update' || ch.field === 'template_category_update') {
        const v = ch.value || {};
        const wabaId = String(entry.id || '');
        const [nums] = wabaId
          ? await pool.query('SELECT id, tenant_id FROM wa_numbers WHERE waba_id=?', [wabaId])
          : [[]];
        const tplName = v.message_template_name;
        const tplLang = v.message_template_language;
        const tplMetaId = v.message_template_id ? String(v.message_template_id) : null;

        for (const n of nums) {
          lastTenantId = Number(n.tenant_id);
          if (ch.field === 'message_template_status_update' && v.event) {
            const newStatus = String(v.event).toUpperCase();
            const reason = v.reason && v.reason !== 'NONE' ? String(v.reason).slice(0, 480) : null;
            if (tplName && tplLang) {
              await pool.query(
                `UPDATE templates SET status=?, rejected_reason=?, synced_at=CURRENT_TIMESTAMP WHERE number_id=? AND name=? AND language=?`,
                [newStatus, reason, n.id, tplName, tplLang]
              );
            } else if (tplMetaId) {
              await pool.query(
                `UPDATE templates SET status=?, rejected_reason=?, synced_at=CURRENT_TIMESTAMP WHERE number_id=? AND meta_id=?`,
                [newStatus, reason, n.id, tplMetaId]
              );
            }
            if (io) {
              io.to(`tenant:${n.tenant_id}`).emit('template:update', {
                number_id: n.id, name: tplName, language: tplLang, status: newStatus, rejected_reason: reason,
              });
            }
            stats++;
          } else if (ch.field === 'template_category_update' && v.new_category) {
            const newCat = String(v.new_category).toUpperCase();
            if (tplName && tplLang) {
              await pool.query(
                `UPDATE templates SET category=?, synced_at=CURRENT_TIMESTAMP WHERE number_id=? AND name=? AND language=?`,
                [newCat, n.id, tplName, tplLang]
              );
            }
            if (io) {
              io.to(`tenant:${n.tenant_id}`).emit('template:update', {
                number_id: n.id, name: tplName, language: tplLang, category: newCat,
              });
            }
            stats++;
          }
        }
        continue;
      }

      if (ch.field !== 'messages') continue;
      const v = ch.value || {};
      const pnid = v.metadata?.phone_number_id;
      const [[num]] = await pool.query('SELECT id, tenant_id FROM wa_numbers WHERE phone_number_id=?', [pnid]);
      if (!num) { unknown++; continue; }
      const tenantId = Number(num.tenant_id);
      lastTenantId = tenantId;

      for (const m of v.messages || []) {
        if (m.type === 'reaction') continue;
        const prof = (v.contacts || []).find((c) => (m.from && c.wa_id === m.from) || (m.from_user_id && c.user_id === m.from_user_id));
        const { conversationId } = await ensureConversation(num.id, {
          wa_id: m.from || null,
          bsuid: m.from_user_id || null,
          name: prof?.profile?.name || null,
          tenant_id: tenantId,
        });
        const p = parseInbound(m);
        const at = new Date(Number(m.timestamp) * 1000);
        const [ins] = await pool.query(
          `INSERT IGNORE INTO messages (tenant_id, conversation_id, number_id, wamid, direction, type, body, media_id, mime, filename, reply_to_wamid, status, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [tenantId, conversationId, num.id, m.id, 'in', p.type, p.body, p.media_id, p.mime, p.filename, p.reply_to, 'received', at]
        );
        if (!ins.affectedRows) continue;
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
        const st = s.status;
        if (!['sent', 'delivered', 'read', 'failed'].includes(st)) continue;
        let result;
        if (st === 'failed') {
          const e = (s.errors || [])[0];
          const text = e ? `${e.code}: ${e.error_data?.details || e.message || e.title}` : 'Failed';
          [result] = await pool.query(`UPDATE messages SET status='failed', error_text=? WHERE wamid=? AND tenant_id=?`, [text.slice(0, 480), s.id, tenantId]);
          // Automatically refund failed message back to client wallet (atomic, zero double-refund)
          await refundFailedWamid(tenantId, s.id, text, io);
        } else {
          const lower = ORDER.slice(0, ORDER.indexOf(st));
          [result] = await pool.query(
            `UPDATE messages SET status=? WHERE wamid=? AND tenant_id=? AND status IN (${lower.map(() => '?').join(',')})`,
            [st, s.id, tenantId, ...lower]
          );
        }
        const brStatus = st === 'failed' ? 'failed' : st;
        const brLower = st === 'failed' ? null : ['pending', 'sent', 'delivered', 'read'].slice(0, ['pending', 'sent', 'delivered', 'read'].indexOf(st));
        await pool.query(
          `UPDATE broadcast_recipients SET status=?${st === 'failed' ? ', error_text=?' : ''} WHERE wamid=?${brLower ? ` AND status IN (${brLower.map(() => '?').join(',')})` : ''}`,
          [brStatus, ...(st === 'failed' ? [((s.errors || [])[0]?.error_data?.details || (s.errors || [])[0]?.message || 'Failed').slice(0, 480)] : []), s.id, ...(brLower || [])]
        );
        if (result.affectedRows) {
          const [[row]] = await pool.query('SELECT id, conversation_id, status, error_text FROM messages WHERE wamid=? AND tenant_id=?', [s.id, tenantId]);
          if (row) io.to(`tenant:${tenantId}`).emit('message:status', row);
          stats++;
        }
      }
    }
  }
  return { msgs, stats, unknown, tenantId: lastTenantId };
}

async function handleWebhookPost(req, res) {
  const raw = req.body;
  const tenantId = req.params.tenantId ? Number(req.params.tenantId) : null;
  if (!Buffer.isBuffer(raw) || !(await verifyWebhookSignature(raw, req.headers['x-hub-signature-256'], tenantId))) {
    await log(tenantId, 'rejected', false, 'Signature mismatch (check Meta App Secret in Webhook Setup)', null);
    return res.sendStatus(401);
  }
  res.sendStatus(200);
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return log(tenantId, 'error', false, 'Invalid JSON', null); }
  try {
    const r = await processPayload(body, req.app.get('io'));
    const note = `${r.msgs} msg, ${r.stats} status${r.unknown ? `, ${r.unknown} unknown number` : ''}`;
    await log(r.tenantId || tenantId, 'event', !r.unknown, note, raw.toString('utf8'));
  } catch (e) {
    console.error('webhook error', e);
    await log(tenantId, 'error', false, e.message, raw.toString('utf8'));
  }
}

router.post('/', express.raw({ type: '*/*', limit: '5mb' }), handleWebhookPost);
router.post('/:tenantId', express.raw({ type: '*/*', limit: '5mb' }), handleWebhookPost);

module.exports = router;
