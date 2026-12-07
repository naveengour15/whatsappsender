const express = require('express');
const multer = require('multer');
const pool = require('../db');
const { requireAuth, requireTenant, requireAdmin } = require('../lib/auth');
const { assertNumberOwned } = require('../lib/tenant');
const {
  syncNumberTemplates,
  uploadSampleForNumber,
  createNumberTemplate,
  deleteNumberTemplate,
} = require('../lib/templateBuilder');

const router = express.Router();
router.use(requireAuth, requireTenant);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } });

router.get('/', async (req, res, next) => {
  try {
    const { number_id } = req.query;
    if (!number_id) return res.status(400).json({ error: 'number_id is required.' });
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });
    const [rows] = await pool.query(
      'SELECT * FROM templates WHERE tenant_id=? AND number_id=? ORDER BY id DESC, name, language',
      [req.tenantId, number_id]
    );
    res.json(rows);
  } catch (e) { next(e); }
});

router.post('/sync', async (req, res, next) => {
  try {
    const numberId = req.body?.number_id;
    if (!(await assertNumberOwned(req.tenantId, numberId))) return res.status(404).json({ error: 'Number not found.' });
    const r = await syncNumberTemplates(req.tenantId, numberId);
    res.json(r);
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
});

// Upload sample Image / Video / PDF to Meta Resumable Upload API -> returns handle for header_handle
router.post('/upload-sample', requireAdmin, upload.single('file'), async (req, res, next) => {
  try {
    const { number_id, header_format } = req.body || {};
    if (!(await assertNumberOwned(req.tenantId, number_id))) return res.status(404).json({ error: 'Number not found.' });
    const r = await uploadSampleForNumber(req.tenantId, number_id, header_format, req.file);
    res.json({ ok: true, ...r });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
});

router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const numberId = req.body?.number_id;
    if (!(await assertNumberOwned(req.tenantId, numberId))) return res.status(404).json({ error: 'Number not found.' });
    const r = await createNumberTemplate(req.tenantId, numberId, req.body || {});
    res.json(r);
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
});

router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const r = await deleteNumberTemplate(req.tenantId, req.params.id);
    res.json(r);
  } catch (e) {
    res.status(e.status || 400).json({ error: e.message });
  }
});

module.exports = router;
