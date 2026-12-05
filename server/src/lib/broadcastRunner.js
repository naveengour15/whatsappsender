const pool = require('../db');
const wa = require('./whatsapp');
const { ensureConversation, renderTemplate } = require('./conversations');

let busy = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function emitProgress(io, broadcastId, extra = {}) {
  try {
    const [[b]] = await pool.query(
      `SELECT b.id, b.number_id, b.status, b.batch_size, b.batch_delay_sec, b.msg_delay_ms,
        b.total_batches, b.batches_completed, b.next_batch_at, b.finished_at,
        COUNT(r.id) AS total,
        COALESCE(SUM(r.status IN ('sent','delivered','read')), 0) AS sent,
        COALESCE(SUM(r.status IN ('delivered','read')), 0) AS delivered,
        COALESCE(SUM(r.status='read'), 0) AS read_count,
        COALESCE(SUM(r.status='failed'), 0) AS failed,
        COALESCE(SUM(r.status='pending'), 0) AS pending
       FROM broadcasts b
       LEFT JOIN broadcast_recipients r ON r.broadcast_id = b.id
       WHERE b.id = ?
       GROUP BY b.id`,
      [broadcastId]
    );
    if (!b) return;
    io.emit('broadcast:progress', {
      ...b,
      total: Number(b.total || 0),
      sent: Number(b.sent || 0),
      delivered: Number(b.delivered || 0),
      read_count: Number(b.read_count || 0),
      failed: Number(b.failed || 0),
      pending: Number(b.pending || 0),
      ...extra,
    });
  } catch (e) {
    console.error('emitProgress err:', e.message);
  }
}

async function runOneBatch(io, b) {
  const num = await wa.getNumber(b.number_id);
  if (!num || !num.is_active) {
    await pool.query(`UPDATE broadcasts SET status='paused', next_batch_at=NULL WHERE id=?`, [b.id]);
    await emitProgress(io, b.id);
    return;
  }

  const [[tpl]] = await pool.query(
    'SELECT header_format FROM templates WHERE number_id=? AND name=? AND language=?',
    [b.number_id, b.template_name, b.language]
  );
  const fmt = tpl && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(tpl.header_format) ? tpl.header_format : null;

  const batchSize = Math.max(1, Math.min(500, Number(b.batch_size || 50)));
  const batchDelaySec = Math.max(0, Math.min(3600, Number(b.batch_delay_sec ?? 15)));
  const msgDelayMs = Math.max(150, Math.min(10000, Number(b.msg_delay_ms || 300)));

  // Find the earliest batch that still has pending recipients
  const [[nextBatchRow]] = await pool.query(
    `SELECT MIN(batch_no) AS batch_no FROM broadcast_recipients WHERE broadcast_id=? AND status='pending'`,
    [b.id]
  );
  if (!nextBatchRow || nextBatchRow.batch_no == null) {
    await pool.query(
      `UPDATE broadcasts SET status='done', batches_completed=total_batches, next_batch_at=NULL, finished_at=NOW() WHERE id=?`,
      [b.id]
    );
    await emitProgress(io, b.id, { phase: 'done' });
    return;
  }

  const currentBatch = Number(nextBatchRow.batch_no);
  const [recips] = await pool.query(
    `SELECT id, phone, name, params_json FROM broadcast_recipients
     WHERE broadcast_id=? AND status='pending' AND batch_no=?
     ORDER BY id LIMIT ?`,
    [b.id, currentBatch, batchSize]
  );

  if (!recips.length) return;

  // Clear cooldown timestamp while actively sending this batch
  if (b.next_batch_at) {
    await pool.query(`UPDATE broadcasts SET next_batch_at=NULL WHERE id=?`, [b.id]);
  }
  await emitProgress(io, b.id, { current_batch: currentBatch, phase: 'sending' });

  let processedInBatch = 0;

  for (const r of recips) {
    // Check pause/cancel every 5 messages to avoid redundant DB queries on every single send
    if (processedInBatch % 5 === 0) {
      const [[cur]] = await pool.query('SELECT status FROM broadcasts WHERE id=?', [b.id]);
      if (cur?.status !== 'running') {
        await emitProgress(io, b.id);
        return;
      }
    }

    let params = [];
    try { params = r.params_json ? JSON.parse(r.params_json) : []; } catch { params = []; }

    try {
      const resp = await wa.sendTemplate(num, r.phone, b.template_name, b.language, params, fmt ? b.header_media_url : null, fmt);
      const wamid = resp.messages?.[0]?.id || null;
      const now = new Date();

      await pool.query(
        `UPDATE broadcast_recipients SET status='sent', wamid=?, sent_at=? WHERE id=?`,
        [wamid, now, r.id]
      );

      // Record in inbox history cleanly without firing heavy Socket.io publishMessage storms
      try {
        const { conversationId } = await ensureConversation(b.number_id, { wa_id: r.phone, name: r.name || null });
        const body = renderTemplate(b.body_text, params);
        const isMetaMedia = fmt && String(b.header_media_url || '').startsWith('media:');
        const mediaParts = isMetaMedia ? String(b.header_media_url).slice(6).split('|') : [];
        const msgType = isMetaMedia ? fmt.toLowerCase() : 'text';
        const msgMediaId = isMetaMedia ? mediaParts[0] || null : null;
        const msgFilename = isMetaMedia ? mediaParts[1] || null : null;
        await pool.query(
          `INSERT IGNORE INTO messages (conversation_id, number_id, wamid, direction, type, body, media_id, filename, status, sent_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [conversationId, b.number_id, wamid, 'out', msgType, body, msgMediaId, msgFilename, 'sent', b.created_by, now]
        );
        await pool.query(
          'UPDATE conversations SET last_message_text=?, last_message_at=? WHERE id=?',
          [body.slice(0, 120), now, conversationId]
        );
      } catch (inboxErr) {
        console.error('broadcast inbox log err:', inboxErr.message);
      }
    } catch (e) {
      await pool.query(
        `UPDATE broadcast_recipients SET status='failed', error_text=? WHERE id=?`,
        [String(e.message || 'Send failed').slice(0, 480), r.id]
      );
      // Token expired/invalid -> pause campaign immediately
      if (e.meta?.code === 190) {
        await pool.query(`UPDATE broadcasts SET status='paused', next_batch_at=NULL WHERE id=?`, [b.id]);
        await emitProgress(io, b.id, { phase: 'paused' });
        return;
      }
      // Meta rate limit -> cool down before continuing
      if (e.meta?.code === 130429 || e.meta?.code === 80007 || e.status === 429) {
        const backoff = Math.max(30, batchDelaySec);
        await pool.query(`UPDATE broadcasts SET next_batch_at=? WHERE id=?`, [new Date(Date.now() + backoff * 1000), b.id]);
        await emitProgress(io, b.id, { current_batch: currentBatch, phase: 'cooldown' });
        return;
      }
    }

    processedInBatch++;

    // Throttled live progress update every 5 messages
    if (processedInBatch % 5 === 0) {
      await emitProgress(io, b.id, { current_batch: currentBatch, phase: 'sending' });
    }

    // Gentle pacing so Node event loop and MySQL stay light
    await sleep(msgDelayMs);
  }

  // Batch finished! Calculate remaining pending rows & completed batches
  const [[rem]] = await pool.query(
    `SELECT
      SUM(status='pending') AS pending_all,
      SUM(status='pending' AND batch_no=?) AS pending_in_batch
     FROM broadcast_recipients WHERE broadcast_id=?`,
    [currentBatch, b.id]
  );

  const pendingAll = Number(rem?.pending_all || 0);
  const pendingInBatch = Number(rem?.pending_in_batch || 0);

  if (pendingAll === 0) {
    await pool.query(
      `UPDATE broadcasts SET status='done', batches_completed=total_batches, next_batch_at=NULL, finished_at=NOW() WHERE id=?`,
      [b.id]
    );
    await emitProgress(io, b.id, { current_batch: currentBatch, phase: 'done' });
    return;
  }

  // Only mark this batch completed and start cooldown when all recipients of this batch are processed
  if (pendingInBatch === 0) {
    const [[doneBatches]] = await pool.query(
      `SELECT COUNT(*) AS c FROM (
         SELECT batch_no FROM broadcast_recipients WHERE broadcast_id=?
         GROUP BY batch_no HAVING SUM(status='pending') = 0
       ) t`,
      [b.id]
    );
    const completed = Number(doneBatches?.c || 0);
    const nextAt = batchDelaySec > 0 ? new Date(Date.now() + batchDelaySec * 1000) : null;
    await pool.query(
      `UPDATE broadcasts SET batches_completed=?, next_batch_at=? WHERE id=?`,
      [completed, nextAt, b.id]
    );
    await emitProgress(io, b.id, { current_batch: currentBatch, phase: nextAt ? 'cooldown' : 'sending' });
  } else {
    await emitProgress(io, b.id, { current_batch: currentBatch, phase: 'sending' });
  }
}

async function tick(io) {
  if (busy) return;
  busy = true;
  try {
    const now = new Date();
    // Promote due scheduled campaigns to running
    await pool.query(
      `UPDATE broadcasts SET status='running', next_batch_at=NULL WHERE status='scheduled' AND scheduled_at <= ?`,
      [now]
    );
    // Pick ONE due running campaign at a time to keep CPU/RAM and MySQL connections minimal
    const [list] = await pool.query(
      `SELECT * FROM broadcasts
       WHERE status='running' AND (next_batch_at IS NULL OR next_batch_at <= ?)
       ORDER BY id ASC LIMIT 1`,
      [now]
    );
    if (list.length) {
      await runOneBatch(io, list[0]);
    }
  } catch (e) {
    console.error('broadcast runner err:', e.message);
  } finally {
    busy = false;
  }
}

function start(io) {
  setInterval(() => tick(io), 3000);
}

module.exports = { start, emitProgress };
