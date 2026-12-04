const express = require('express');
const pool = require('../db');
const { requireAuth } = require('../lib/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const numberId = req.query.number_id ? Number(req.query.number_id) : null;
    const whereNum = numberId ? 'WHERE number_id=?' : '';
    const andNum = numberId ? 'AND number_id=?' : '';
    const args = numberId ? [numberId] : [];

    const [[msgToday]] = await pool.query(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(direction='in'), 0) AS inbound,
        COALESCE(SUM(direction='out'), 0) AS outbound
       FROM messages
       WHERE created_at >= CURDATE() ${andNum}`,
      args
    );

    const [[msgAll]] = await pool.query(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(direction='in'), 0) AS inbound,
        COALESCE(SUM(direction='out'), 0) AS outbound,
        COALESCE(SUM(status='failed'), 0) AS failed
       FROM messages ${whereNum}`,
      args
    );

    const [[convStats]] = await pool.query(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(unread_count), 0) AS unread,
        COALESCE(SUM(last_inbound_at >= (NOW() - INTERVAL 24 HOUR)), 0) AS open_windows
       FROM conversations ${whereNum}`,
      args
    );

    const [[contactStats]] = await pool.query(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(opted_out=1), 0) AS opted_out
       FROM contacts ${whereNum}`,
      args
    );

    const [[tplStats]] = await pool.query(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(status='APPROVED'), 0) AS approved
       FROM templates ${whereNum}`,
      args
    );

    const [[bcStats]] = await pool.query(
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(status IN ('running','scheduled')), 0) AS active
       FROM broadcasts ${whereNum}`,
      args
    );

    const [[bcRecip]] = await pool.query(
      `SELECT
        COALESCE(SUM(br.status IN ('sent','delivered','read')), 0) AS sent,
        COALESCE(SUM(br.status IN ('delivered','read')), 0) AS delivered,
        COALESCE(SUM(br.status='read'), 0) AS read_count
       FROM broadcast_recipients br
       JOIN broadcasts b ON b.id = br.broadcast_id
       ${numberId ? 'WHERE b.number_id=?' : ''}`,
      args
    );

    // 7-day daily message trend
    const [trendRows] = await pool.query(
      `SELECT
        DATE_FORMAT(created_at, '%Y-%m-%d') AS day,
        COALESCE(SUM(direction='in'), 0) AS inbound,
        COALESCE(SUM(direction='out'), 0) AS outbound,
        COUNT(*) AS total
       FROM messages
       WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) ${andNum}
       GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
       ORDER BY day ASC`,
      args
    );

    const trendMap = new Map(trendRows.map((r) => [r.day, r]));
    const trend = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      const hit = trendMap.get(iso);
      trend.push({
        day: iso,
        label: d.toLocaleDateString('en-IN', { weekday: 'short' }),
        inbound: Number(hit?.inbound || 0),
        outbound: Number(hit?.outbound || 0),
        total: Number(hit?.total || 0),
      });
    }

    // Per-number overview
    const [numbers] = await pool.query(
      `SELECT n.id, n.label, n.display_phone, n.is_active, n.subscribed,
        (SELECT COUNT(*) FROM contacts c WHERE c.number_id=n.id) AS contacts,
        (SELECT COUNT(*) FROM conversations cv WHERE cv.number_id=n.id) AS conversations,
        (SELECT COALESCE(SUM(cv.unread_count),0) FROM conversations cv WHERE cv.number_id=n.id) AS unread,
        (SELECT COUNT(*) FROM messages m WHERE m.number_id=n.id AND m.created_at >= CURDATE()) AS today_msgs
       FROM wa_numbers n
       ORDER BY n.id`
    );

    // Recent conversations
    const [recent] = await pool.query(
      `SELECT cv.id, cv.number_id, cv.last_message_text, cv.last_message_at, cv.last_inbound_at, cv.unread_count,
        ct.name, ct.wa_id, n.label AS number_label
       FROM conversations cv
       JOIN contacts ct ON ct.id = cv.contact_id
       JOIN wa_numbers n ON n.id = cv.number_id
       ${numberId ? 'WHERE cv.number_id=?' : ''}
       ORDER BY COALESCE(cv.last_message_at, cv.created_at) DESC
       LIMIT 8`,
      args
    );

    res.json({
      kpis: {
        messages_today: Number(msgToday.total || 0),
        inbound_today: Number(msgToday.inbound || 0),
        outbound_today: Number(msgToday.outbound || 0),
        messages_total: Number(msgAll.total || 0),
        inbound_total: Number(msgAll.inbound || 0),
        outbound_total: Number(msgAll.outbound || 0),
        failed_total: Number(msgAll.failed || 0),
        conversations_total: Number(convStats.total || 0),
        unread_total: Number(convStats.unread || 0),
        open_windows: Number(convStats.open_windows || 0),
        contacts_total: Number(contactStats.total || 0),
        opted_out: Number(contactStats.opted_out || 0),
        templates_total: Number(tplStats.total || 0),
        templates_approved: Number(tplStats.approved || 0),
        broadcasts_total: Number(bcStats.total || 0),
        broadcasts_active: Number(bcStats.active || 0),
        broadcast_sent: Number(bcRecip.sent || 0),
        broadcast_delivered: Number(bcRecip.delivered || 0),
        broadcast_read: Number(bcRecip.read_count || 0),
      },
      trend,
      numbers: numbers.map((n) => ({
        ...n,
        contacts: Number(n.contacts),
        conversations: Number(n.conversations),
        unread: Number(n.unread),
        today_msgs: Number(n.today_msgs),
      })),
      recent,
    });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
