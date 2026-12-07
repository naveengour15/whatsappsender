const express = require('express');
const { Readable } = require('stream');
const { requireAuth, requireTenant } = require('../lib/auth');
const { assertNumberOwned } = require('../lib/tenant');
const wa = require('../lib/whatsapp');

const router = express.Router();
router.use(requireAuth, requireTenant);

router.get('/:numberId/:mediaId', async (req, res) => {
  try {
    const owned = await assertNumberOwned(req.tenantId, req.params.numberId);
    if (!owned) return res.sendStatus(404);
    const n = await wa.getNumber(req.params.numberId);
    if (!n) return res.sendStatus(404);
    const { response, mime } = await wa.fetchMedia(n, req.params.mediaId);
    res.setHeader('Content-Type', mime || response.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    Readable.fromWeb(response.body).pipe(res);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

module.exports = router;
