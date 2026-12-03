const express = require('express');
const { Readable } = require('stream');
const { requireAuth } = require('../lib/auth');
const wa = require('../lib/whatsapp');

const router = express.Router();

router.get('/:numberId/:mediaId', requireAuth, async (req, res) => {
  try {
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
