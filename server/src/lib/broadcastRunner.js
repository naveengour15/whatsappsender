const pool = require('../db');
const wa = require('./whatsapp');
const { ensureConversation, publishMessage, renderTemplate } = require('./conversations');

let busy = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runOne(io, b) {
  const num = await wa.getNumber(b.number_id);
  if (!num || !num.is_active) {
    await pool.query(`UPDATE broadcasts SET status='paused' WHERE id=?`, [b.id]);
    return;
  }
  const [[tpl]] = await pool.query('SELECT header_format FROM templates WHERE number_id=? AND name=? AND language=?', [b.number_id, b.template_name, b.language]);
  const fmt = tpl && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(tpl.header_format) ? tpl.header_format : null;

  const [recips] = await pool.query(`SELECT * FROM broadcast_recipients WHERE broadcast_id=? AND status='pending' ORDER BY id LIMIT 10`, [b.id]);
  if (!recips.length) {
    await pool.query(`UPDATE broadcasts SET status='done', finished_at=? WHERE id=?`, [new Date(), b.id]);
    return;
  }
  for (const r of recips) {
    const [[cur]] = await pool.query('SELECT status FROM broadcasts WHERE id=?', [b.id]);
    if (cur?.status !== 'running') return; // pause/cancel turant mane
    const params = r.params_json ? JSON.parse(r.params_json) : [];
    try {
      const resp = await wa.sendTemplate(num, r.phone, b.template_name, b.language, params, fmt ? b.header_media_url : null, fmt);
      const wamid = resp.messages?.[0]?.id || null;
      const now = new Date();
      await pool.query(`UPDATE broadcast_recipients SET status='sent', wamid=?, sent_at=? WHERE id=?`, [wamid, now, r.id]);
      // Inbox me bhi dikhao
      const { conversationId } = await ensureConversation(b.number_id, { wa_id: r.phone, name: r.name });
      const body = renderTemplate(b.body_text, params);
      const [ins] = await pool.query(
        `INSERT INTO messages (conversation_id, number_id, wamid, direction, type, body, status, sent_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        [conversationId, b.number_id, wamid, 'out', 'text', body, 'sent', b.created_by, now]);
      await pool.query('UPDATE conversations SET last_message_text=?, last_message_at=? WHERE id=?', [body.slice(0, 120), now, conversationId]);
      await publishMessage(io, ins.insertId);
    } catch (e) {
      await pool.query(`UPDATE broadcast_recipients SET status='failed', error_text=? WHERE id=?`, [String(e.message).slice(0, 480), r.id]);
      if (e.meta?.code === 190) { // token expire/invalid: baaki bhi fail honge, rok do
        await pool.query(`UPDATE broadcasts SET status='paused' WHERE id=?`, [b.id]);
        return;
      }
    }
    await sleep(150);
  }
}

async function tick(io) {
  if (busy) return;
  busy = true;
  try {
    await pool.query(`UPDATE broadcasts SET status='running' WHERE status='scheduled' AND scheduled_at<=?`, [new Date()]);
    const [list] = await pool.query(`SELECT * FROM broadcasts WHERE status='running' ORDER BY id`);
    for (const b of list) await runOne(io, b);
  } catch (e) {
    console.error('broadcast runner', e.message);
  } finally {
    busy = false;
  }
}

function start(io) {
  setInterval(() => tick(io), 2000);
}

module.exports = { start };
