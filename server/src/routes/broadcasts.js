const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const XLSX = require('xlsx');
const pool = require('../db');
const { requireAuth, requireTenant } = require('../lib/auth');
const { assertNumberOwned } = require('../lib/tenant');
const { getRateForCategory, getWalletBalance } = require('../lib/wallet');
const { normalizePhone, renderTemplate } = require('../lib/conversations');
const { emitProgress } = require('../lib/broadcastRunner');
const wa = require('../lib/whatsapp');

const router = express.Router();
router.use(requireAuth, requireTenant);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } });
const TMP_DIR = path.join(os.tmpdir(), 'fsr-wa-uploads');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

function cleanupOldUploads() {
  try {
    const cutoff = Date.now() - 3600 * 1000;
    for (const f of fs.readdirSync(TMP_DIR)) {
      const fp = path.join(TMP_DIR, f);
      const st = fs.statSync(fp);
      if (st.mtimeMs < cutoff) fs.unlinkSync(fp);
    }
  } catch { /* ignore */ }
}

function saveTempUpload(payload) {
  cleanupOldUploads();
  const id = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(path.join(TMP_DIR, `${id}.json`), JSON.stringify(payload));
  return id;
}

function readTempUpload(id) {
  if (!id || !/^[0-9a-f]{24}$/.test(String(id))) return null;
  const fp = path.join(TMP_DIR, `${id}.json`);
  if (!fs.existsSync(fp)) return null;
  return JSON.parse(fs.readFileSync(fp, 'utf8'));
}

function deleteTempUpload(id) {
  if (!id || !/^[0-9a-f]{24}$/.test(String(id))) return;
  try { fs.unlinkSync(path.join(TMP_DIR, `${id}.json`)); } catch { /* ignore */ }
}

function toNumbers(r) {
  return {
    ...r,
    total: Number(r.total || 0),
    sent: Number(r.sent || 0),
    delivered: Number(r.delivered || 0),
    read_count: Number(r.read_count || 0),
    failed: Number(r.failed || 0),
    pending: Number(r.pending || 0),
    batch_size: Number(r.batch_size || 50),
    batch_delay_sec: Number(r.batch_delay_sec ?? 15),
    msg_delay_ms: Number(r.msg_delay_ms || 300),
    total_batches: Number(r.total_batches || 1),
    batches_completed: Number(r.batches_completed || 0),
  };
}

const AGG_SQL = `SELECT b.*,
  COUNT(r.id) AS total,
  COALESCE(SUM(r.status IN ('sent','delivered','read')), 0) AS sent,
  COALESCE(SUM(r.status IN ('delivered','read')), 0) AS delivered,
  COALESCE(SUM(r.status='read'), 0) AS read_count,
  COALESCE(SUM(r.status='failed'), 0) AS failed,
  COALESCE(SUM(r.status='pending'), 0) AS pending
  FROM broadcasts b
  LEFT JOIN broadcast_recipients r ON r.broadcast_id = b.id`;

async function contactsAudience(tenantId, numberId, a = {}) {
  const where = ['c.tenant_id=?', 'c.number_id=?', 'c.opted_out=0', 'c.wa_id IS NOT NULL'];
  const vals = [tenantId, numberId];
  if (a.mode === 'tags' && a.tags?.length) {
    where.push(`EXISTS (SELECT 1 FROM contact_tags ct JOIN tags t ON t.id=ct.tag_id WHERE ct.contact_id=c.id AND t.tenant_id=? AND t.name IN (${a.tags.map(() => '?').join(',')}))`);
    vals.push(tenantId, ...a.tags);
  } else if (a.mode === 'ids') {
    if (!a.ids?.length) return [];
    where.push(`c.id IN (${a.ids.map(() => '?').join(',')})`);
    vals.push(...a.ids);
  }
  const [rows] = await pool.query(`SELECT c.id, c.wa_id, c.name, c.email FROM contacts c WHERE ${where.join(' AND ')} ORDER BY c.id LIMIT 10000`, vals);
  return rows;
}

async function prepareExcelRecipients(tenantId, numberId, uploadData, phoneCol, nameCol) {
  const [optRows] = await pool.query('SELECT wa_id FROM contacts WHERE tenant_id=? AND number_id=? AND opted_out=1 AND wa_id IS NOT NULL', [tenantId, numberId]);
  const optedOut = new Set(optRows.map((x) => x.wa_id));
  const seen = new Set();

  const valid = [];
  let invalid = 0;
  let duplicates = 0;
  let optedOutCount = 0;

  for (const row of uploadData.rows) {
    const rawPhone = row[phoneCol];
    const phone = normalizePhone(rawPhone);
    if (!phone || phone.length < 10 || phone.length > 15) { invalid++; continue; }
    if (seen.has(phone)) { duplicates++; continue; }
    seen.add(phone);
    if (optedOut.has(phone)) { optedOutCount++; continue; }
    const name = nameCol ? String(row[nameCol] || '').trim() || null : null;
    valid.push({ phone, name, row });
  }
  return { valid, invalid, duplicates, optedOutCount };
}

async function prepareCampaignRecipients(tenantId, numberId, sourceCampaignId, filter = 'all') {
  const [[src]] = await pool.query('SELECT id, name FROM broadcasts WHERE id=? AND number_id=? AND tenant_id=?', [sourceCampaignId, numberId, tenantId]);
  if (!src) throw new Error('Selected previous campaign was not found.');

  const statusCond = {
    all: '',
    sent: `AND r.status IN ('sent','delivered','read')`,
    delivered: `AND r.status IN ('delivered','read')`,
    read: `AND r.status='read'`,
    unread_delivered: `AND r.status='delivered'`,
    failed: `AND r.status='failed'`,
    pending: `AND r.status='pending'`,
  }[filter] ?? '';

  const [rows] = await pool.query(
    `SELECT r.phone, MAX(r.name) AS name, MAX(c.email) AS email, MAX(c.id) AS contact_id
     FROM broadcast_recipients r
     LEFT JOIN contacts c ON c.tenant_id=? AND c.number_id=? AND c.wa_id=r.phone
     WHERE r.broadcast_id=? ${statusCond}
     GROUP BY r.phone
     ORDER BY MIN(r.id) ASC`,
    [tenantId, numberId, src.id]
  );

  const [optRows] = await pool.query('SELECT wa_id FROM contacts WHERE tenant_id=? AND number_id=? AND opted_out=1 AND wa_id IS NOT NULL', [tenantId, numberId]);
  const optedOut = new Set(optRows.map((x) => x.wa_id));

  const valid = [];
  let optedOutCount = 0;
  for (const r of rows) {
    if (optedOut.has(r.phone)) { optedOutCount++; continue; }
    valid.push({ contactId: r.contact_id || null, phone: r.phone, name: r.name || null, email: r.email || '' });
  }
  return { sourceName: src.name, valid, optedOutCount };
}

// Upload local Image / Video / Document directly to Meta Media API for template headers
router.post('/upload-header-media', upload.single('file'), async (req, res, next) => {
  try {
    const numberId = req.body?.number_id;
    const expectedFmt = String(req.body?.header_format || '').toUpperCase();
    if (!numberId) return res.status(400).json({ error: 'number_id is required.' });
    if (!req.file) return res.status(400).json({ error: 'Please choose a file to upload.' });

    const mime = req.file.mimetype || 'application/octet-stream';
    if (expectedFmt === 'IMAGE') {
      if (!/^image\/(jpeg|png|webp)$/i.test(mime)) return res.status(400).json({ error: 'Please upload a JPG or PNG image.' });
      if (req.file.size > 5 * 1024 * 1024) return res.status(400).json({ error: 'Image must be smaller than 5 MB (Meta WhatsApp limit).' });
    } else if (expectedFmt === 'VIDEO') {
      if (!/^video\/(mp4|3gpp)$/i.test(mime)) return res.status(400).json({ error: 'Please upload an MP4 video.' });
    }

    if (!(await assertNumberOwned(req.tenantId, numberId))) return res.status(404).json({ error: 'WhatsApp number not found.' });
    const num = await wa.getNumber(numberId);
    if (!num) return res.status(404).json({ error: 'WhatsApp number not found.' });

    const filename = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const mediaId = await wa.uploadMedia(num, req.file.buffer, mime, filename);
    const safeName = filename.replace(/\|/g, '_').slice(0, 140);
    res.json({
      media_id: mediaId,
      media_ref: `media:${mediaId}|${safeName}`,
      filename,
      mime,
      size: req.file.size,
    });
  } catch (e) {
    res.status(400).json({ error: e.message || 'Media upload to Meta failed.' });
  }
});

// Parse uploaded Excel (.xlsx, .xls) or CSV file
router.post('/parse-file', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Please upload an Excel (.xlsx/.xls) or CSV file.' });
  try {
    const wb = XLSX.read(req.file.buffer, { type: 'buffer', raw: false });
    const firstSheet = wb.SheetNames[0];
    if (!firstSheet) return res.status(400).json({ error: 'No sheet found in the uploaded file.' });
    const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '', raw: false });
    const rows = rawRows
      .map((r) => {
        const clean = {};
        for (const [k, v] of Object.entries(r)) {
          const key = String(k || '').trim();
          if (key && !key.startsWith('__EMPTY')) clean[key] = String(v ?? '').trim();
        }
        return clean;
      })
      .filter((r) => Object.values(r).some((v) => v !== ''));

    if (!rows.length) return res.status(400).json({ error: 'The uploaded file has no data rows.' });
    if (rows.length > 15000) return res.status(400).json({ error: 'Maximum 15,000 rows per upload are supported.' });

    const columns = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    const detectedPhone = columns.find((c) => /^(phone|mobile|whatsapp|number|mob|tel|contact|wa_id|phone.?number|mobile.?number)$/i.test(c))
      || columns.find((c) => /(phone|mobile|whatsapp|number|mob|tel)/i.test(c))
      || columns[0] || '';
    const detectedName = columns.find((c) => /^(name|full.?name|customer|client|contact.?name)$/i.test(c))
      || columns.find((c) => /(name|customer|client)/i.test(c))
      || '';

    const uploadId = saveTempUpload({ filename: req.file.originalname, columns, rows });
    res.json({
      upload_id: uploadId,
      filename: req.file.originalname,
      columns,
      total_rows: rows.length,
      detected_phone_col: detectedPhone,
      detected_name_col: detectedName,
      preview: rows.slice(0, 5),
    });
  } catch (e) {
    res.status(400).json({ error: `Could not read file: ${e.message}` });
  }
});

// Preview validated Excel count (excluding invalid, duplicate, opted-out)
router.post('/preview-excel', async (req, res, next) => {
  try {
    const { number_id, upload_id, phone_col, name_col } = req.body || {};
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });
    const uploadData = readTempUpload(upload_id);
    if (!uploadData) return res.status(400).json({ error: 'Uploaded file expired. Please upload again.' });
    if (!phone_col) return res.status(400).json({ error: 'Select the phone number column.' });
    const stats = await prepareExcelRecipients(req.tenantId, number_id, uploadData, phone_col, name_col);
    res.json({
      valid: stats.valid.length,
      invalid: stats.invalid,
      duplicates: stats.duplicates,
      opted_out: stats.optedOutCount,
      sample_row: stats.valid[0]?.row || null,
    });
  } catch (e) { next(e); }
});

router.post('/audience-count', async (req, res, next) => {
  try {
    if (!(await assertNumberOwned(req.tenantId, req.body?.number_id))) return res.status(404).json({ error: 'Number not found.' });
    const rows = await contactsAudience(req.tenantId, req.body?.number_id, req.body?.audience);
    res.json({ count: rows.length });
  } catch (e) { next(e); }
});

router.post('/preview-campaign', async (req, res, next) => {
  try {
    const { number_id, source_campaign_id, filter = 'all' } = req.body || {};
    if (!number_id || !source_campaign_id) return res.status(400).json({ error: 'Select a previous campaign.' });
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });
    const stats = await prepareCampaignRecipients(req.tenantId, number_id, source_campaign_id, filter);
    res.json({
      source_name: stats.sourceName,
      valid: stats.valid.length,
      opted_out: stats.optedOutCount,
      sample: stats.valid[0] || null,
    });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

// List broadcast campaign history (single optimized aggregate query)
router.get('/', async (req, res, next) => {
  try {
    const { number_id } = req.query;
    if (!number_id) return res.status(400).json({ error: 'number_id is required' });
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });
    const [rows] = await pool.query(
      `${AGG_SQL} WHERE b.tenant_id=? AND b.number_id=? GROUP BY b.id ORDER BY b.id DESC LIMIT 100`,
      [req.tenantId, number_id]
    );
    res.json(rows.map(toNumbers));
  } catch (e) { next(e); }
});

// Campaign detail + paginated/filtered recipient history
router.get('/:id', async (req, res, next) => {
  try {
    const [[b]] = await pool.query(`${AGG_SQL} WHERE b.id=? AND b.tenant_id=? GROUP BY b.id`, [req.params.id, req.tenantId]);
    if (!b) return res.status(404).json({ error: 'Broadcast not found' });

    const where = ['broadcast_id=?'];
    const vals = [b.id];
    if (req.query.status) { where.push('status=?'); vals.push(req.query.status); }
    if (req.query.batch) { where.push('batch_no=?'); vals.push(Number(req.query.batch)); }
    if (req.query.q) {
      const like = `%${req.query.q.trim()}%`;
      where.push('(phone LIKE ? OR name LIKE ?)');
      vals.push(like, like);
    }

    const page = Math.max(1, Number(req.query.page || 1));
    const limit = 100;
    const offset = (page - 1) * limit;

    const [[{ c: filteredTotal }]] = await pool.query(
      `SELECT COUNT(*) c FROM broadcast_recipients WHERE ${where.join(' AND ')}`,
      vals
    );
    const [recips] = await pool.query(
      `SELECT id, phone, name, batch_no, status, error_text, sent_at
       FROM broadcast_recipients
       WHERE ${where.join(' AND ')}
       ORDER BY batch_no ASC, id ASC
       LIMIT ? OFFSET ?`,
      [...vals, limit, offset]
    );

    res.json({
      broadcast: toNumbers(b),
      recipients: recips,
      filtered_total: Number(filteredTotal || 0),
      page,
      pages: Math.max(1, Math.ceil(Number(filteredTotal || 0) / limit)),
    });
  } catch (e) { next(e); }
});

// Export campaign recipient report as CSV
router.get('/:id/export', async (req, res, next) => {
  try {
    const [[b]] = await pool.query('SELECT id, name FROM broadcasts WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    if (!b) return res.status(404).json({ error: 'Broadcast not found' });
    const [rows] = await pool.query(
      'SELECT batch_no, name, phone, status, sent_at, error_text FROM broadcast_recipients WHERE broadcast_id=? ORDER BY batch_no, id',
      [b.id]
    );
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = ['Batch,Name,Phone,Status,Sent At,Error'];
    for (const r of rows) {
      lines.push([r.batch_no, r.name || '', `+${r.phone}`, r.status, r.sent_at ? new Date(r.sent_at).toISOString() : '', r.error_text || ''].map(esc).join(','));
    }
    const safeName = String(b.name || 'broadcast').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 50);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}_report.csv"`);
    res.send(lines.join('\r\n'));
  } catch (e) { next(e); }
});

// Create & launch/schedule a broadcast (supports Excel upload OR Contacts + Batch size/delay)
router.post('/', async (req, res, next) => {
  try {
    const {
      number_id,
      name,
      template_id,
      source_type = 'contacts', // 'excel' | 'contacts' | 'campaign'
      upload_id,
      phone_col,
      name_col,
      source_campaign_id,
      campaign_filter = 'all',
      audience: aud,
      vars,
      header_media_url,
      batch_size,
      batch_delay_sec,
      msg_delay_ms,
      scheduled_at,
    } = req.body || {};

    if (!number_id || !name || !template_id) {
      return res.status(400).json({ error: 'Campaign name, WhatsApp number, and template are required.' });
    }
    if (!(await assertNumberOwned(req.tenantId, number_id))) {
      return res.status(404).json({ error: 'WhatsApp number not found.' });
    }

    const [[t]] = await pool.query('SELECT * FROM templates WHERE id=? AND number_id=? AND tenant_id=?', [template_id, number_id, req.tenantId]);
    if (!t) return res.status(404).json({ error: 'Template not found.' });
    if (t.status !== 'APPROVED') return res.status(400).json({ error: `Template is not approved (${t.status}).` });

    const fmt = ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(t.header_format) ? t.header_format : null;
    if (fmt && !header_media_url) {
      return res.status(400).json({ error: `Header requires a public ${fmt.toLowerCase()} URL.` });
    }

    const mapping = Array.isArray(vars) ? vars : [];
    if (mapping.length < t.var_count) {
      return res.status(400).json({ error: `This template requires ${t.var_count} variable(s). Please map all variables.` });
    }
    for (const v of mapping.slice(0, t.var_count)) {
      if (v.type === 'text' && !String(v.value || '').trim()) {
        return res.status(400).json({ error: 'Please enter custom text for all custom variables.' });
      }
      if (v.type === 'column' && !String(v.column || '').trim()) {
        return res.status(400).json({ error: 'Please select an Excel column for each mapped variable.' });
      }
    }

    const batchSize = Math.max(1, Math.min(500, Number(batch_size || 50)));
    const batchDelaySec = Math.max(0, Math.min(3600, Number(batch_delay_sec ?? 15)));
    const msgDelayMs = Math.max(150, Math.min(5000, Number(msg_delay_ms || 300)));

    let preparedRows = [];
    let sourceFilename = null;

    if (source_type === 'excel') {
      const uploadData = readTempUpload(upload_id);
      if (!uploadData) return res.status(400).json({ error: 'Uploaded file expired. Please upload the Excel/CSV file again.' });
      if (!phone_col) return res.status(400).json({ error: 'Please select the phone number column.' });
      sourceFilename = uploadData.filename;
      const { valid } = await prepareExcelRecipients(req.tenantId, number_id, uploadData, phone_col, name_col);
      if (!valid.length) {
        return res.status(400).json({ error: 'No valid phone numbers found in the uploaded file (invalid/opted-out rows were skipped).' });
      }
      preparedRows = valid.map((item, idx) => {
        const params = mapping.slice(0, t.var_count).map((v) => {
          if (v.type === 'text') return String(v.value).trim();
          const val = String(item.row[v.column] ?? '').trim();
          return val || item.name || item.phone;
        });
        return { contactId: null, phone: item.phone, name: item.name, params, batchNo: Math.floor(idx / batchSize) + 1 };
      });
    } else if (source_type === 'campaign') {
      if (!source_campaign_id) return res.status(400).json({ error: 'Please select a previous campaign.' });
      const { sourceName, valid } = await prepareCampaignRecipients(req.tenantId, number_id, source_campaign_id, campaign_filter);
      if (!valid.length) {
        return res.status(400).json({ error: 'No eligible recipients found in the selected campaign filter (opted-out users are excluded).' });
      }
      sourceFilename = `From: ${sourceName}`.slice(0, 250);
      preparedRows = valid.map((c, idx) => {
        const params = mapping.slice(0, t.var_count).map((v) => {
          if (v.type === 'text') return String(v.value).trim();
          if (v.field === 'phone') return c.phone;
          if (v.field === 'email') return c.email || '';
          return c.name || c.phone;
        });
        return { contactId: c.contactId, phone: c.phone, name: c.name, params, batchNo: Math.floor(idx / batchSize) + 1 };
      });
    } else {
      const contacts = await contactsAudience(req.tenantId, number_id, aud);
      if (!contacts.length) {
        return res.status(400).json({ error: 'No eligible contacts found in this audience (opted-out contacts are excluded).' });
      }
      preparedRows = contacts.map((c, idx) => {
        const params = mapping.slice(0, t.var_count).map((v) => {
          if (v.type === 'text') return String(v.value).trim();
          if (v.field === 'phone') return c.wa_id;
          if (v.field === 'email') return c.email || '';
          return c.name || c.wa_id;
        });
        return { contactId: c.id, phone: c.wa_id, name: c.name, params, batchNo: Math.floor(idx / batchSize) + 1 };
      });
    }

    // Resolve per-message category + media rate (Client charge + Meta cost) and check wallet balance before launch
    const { category: tplCat, rate: unitCost, metaCost: unitMetaCost } = await getRateForCategory(req.tenantId, t.category || 'MARKETING', fmt);
    const walletBal = await getWalletBalance(req.tenantId);
    const estTotal = Number((preparedRows.length * unitCost).toFixed(2));
    if (unitCost > 0 && walletBal < unitCost) {
      return res.status(402).json({
        code: 'INSUFFICIENT_BALANCE',
        error: `Insufficient wallet balance (Available: ₹${walletBal.toFixed(2)}, Needed per ${tplCat} msg: ₹${unitCost.toFixed(2)}). Please recharge your wallet first.`,
      });
    }

    const totalBatches = Math.max(1, Math.ceil(preparedRows.length / batchSize));
    const when = scheduled_at ? new Date(scheduled_at) : null;
    const future = when && when.getTime() > Date.now() + 30000;

    const [r] = await pool.query(
      `INSERT INTO broadcasts
       (tenant_id, number_id, name, template_name, language, category, unit_cost, unit_meta_cost, body_text, header_media_url, status,
        batch_size, batch_delay_sec, msg_delay_ms, total_batches, batches_completed,
        source_type, source_filename, scheduled_at, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        req.tenantId, number_id, String(name).trim(), t.name, t.language, tplCat, unitCost, unitMetaCost, t.body_text, fmt ? header_media_url : null,
        future ? 'scheduled' : 'running',
        batchSize, batchDelaySec, msgDelayMs, totalBatches, 0,
        source_type === 'excel' ? 'excel' : source_type === 'campaign' ? 'campaign' : 'contacts', sourceFilename,
        future ? when : null, req.user.id,
      ]
    );

    const insertValues = preparedRows.map((x) => [
      r.insertId, x.contactId, x.phone, x.name, JSON.stringify(x.params), x.batchNo,
    ]);
    for (let i = 0; i < insertValues.length; i += 500) {
      await pool.query(
        'INSERT INTO broadcast_recipients (broadcast_id, contact_id, phone, name, params_json, batch_no) VALUES ?',
        [insertValues.slice(i, i + 500)]
      );
    }

    if (source_type === 'excel' && upload_id) deleteTempUpload(upload_id);
    emitProgress(req.app.get('io'), r.insertId);

    res.json({
      id: r.insertId,
      total: insertValues.length,
      total_batches: totalBatches,
      category: tplCat,
      unit_cost: unitCost,
      estimated_cost: estTotal,
      sample: renderTemplate(t.body_text, preparedRows[0].params),
    });
  } catch (e) { next(e); }
});

const setStatus = (to, from) => async (req, res, next) => {
  try {
    const [r] = await pool.query(
      `UPDATE broadcasts SET status=?, next_batch_at=NULL WHERE id=? AND tenant_id=? AND status IN (${from.map(() => '?').join(',')})`,
      [to, req.params.id, req.tenantId, ...from]
    );
    if (!r.affectedRows) return res.status(400).json({ error: 'Cannot perform this action in the current status.' });
    if (to === 'cancelled') await pool.query(`UPDATE broadcasts SET finished_at=NOW() WHERE id=? AND tenant_id=?`, [req.params.id, req.tenantId]);
    emitProgress(req.app.get('io'), Number(req.params.id));
    res.json({ ok: true });
  } catch (e) { next(e); }
};

router.post('/:id/pause', setStatus('paused', ['running', 'scheduled']));
router.post('/:id/resume', setStatus('running', ['paused']));
router.post('/:id/cancel', setStatus('cancelled', ['running', 'scheduled', 'paused']));

router.post('/:id/retry-failed', async (req, res, next) => {
  try {
    const [[own]] = await pool.query('SELECT id FROM broadcasts WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    if (!own) return res.status(404).json({ error: 'Broadcast not found.' });
    const [r] = await pool.query(
      `UPDATE broadcast_recipients SET status='pending', error_text=NULL WHERE broadcast_id=? AND status='failed'`,
      [own.id]
    );
    if (r.affectedRows) {
      await pool.query(
        `UPDATE broadcasts SET status='running', next_batch_at=NULL, finished_at=NULL WHERE id=? AND tenant_id=? AND status IN ('done','paused')`,
        [own.id, req.tenantId]
      );
      emitProgress(req.app.get('io'), Number(own.id));
    }
    res.json({ retried: r.affectedRows });
  } catch (e) { next(e); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const [[b]] = await pool.query('SELECT status FROM broadcasts WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    if (!b) return res.status(404).json({ error: 'Broadcast not found.' });
    if (b.status === 'running') return res.status(400).json({ error: 'Pause or cancel the running broadcast before deleting it.' });
    await pool.query('DELETE FROM broadcasts WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
