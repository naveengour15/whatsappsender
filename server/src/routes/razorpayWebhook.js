const express = require('express');
const pool = require('../db');
const { getRazorpayConfig } = require('../lib/wallet');
const { verifyWebhookSignature, settlePaymentRecord } = require('../lib/razorpayVerify');

const router = express.Router();

// Razorpay Background Webhook (payment.captured, order.paid, payment.failed)
// Guarantees onboarding activation & wallet credit even if client's browser drops after paying!
router.post('/', express.raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
  try {
    const raw = req.body;
    const sig = req.headers['x-razorpay-signature'];
    const rzp = await getRazorpayConfig();

    if (!rzp.webhook_secret) {
      return res.status(400).json({ error: 'Razorpay webhook secret not configured.' });
    }
    if (!Buffer.isBuffer(raw) || !verifyWebhookSignature(raw, sig, rzp.webhook_secret)) {
      return res.status(401).json({ error: 'Invalid Razorpay webhook signature.' });
    }

    let event;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid JSON payload.' });
    }

    const evName = String(event?.event || '');
    const payEntity = event?.payload?.payment?.entity || null;
    const orderEntity = event?.payload?.order?.entity || null;

    if (evName === 'payment.captured' || evName === 'order.paid') {
      const orderId = payEntity?.order_id || orderEntity?.id;
      const paymentId = payEntity?.id;
      const paidPaise = Number(payEntity?.amount ?? orderEntity?.amount_paid ?? 0);
      const currency = String(payEntity?.currency || orderEntity?.currency || 'INR').toUpperCase();

      if (orderId && paymentId && currency === 'INR') {
        const [[pay]] = await pool.query(
          `SELECT * FROM payments WHERE razorpay_order_id=? LIMIT 1`,
          [orderId]
        );
        if (pay && pay.status !== 'paid') {
          const expectedPaise = Math.round(Number(pay.total_amount || pay.amount || 0) * 100);
          if (expectedPaise > 0 && paidPaise === expectedPaise) {
            await settlePaymentRecord(pay, paymentId, {
              io: req.app.get('io'),
              source: 'webhook',
            });
          }
        }
      }
    } else if (evName === 'payment.failed') {
      const orderId = payEntity?.order_id;
      if (orderId) {
        await pool.query(
          `UPDATE payments SET status='failed' WHERE razorpay_order_id=? AND status='created'`,
          [orderId]
        );
      }
    }

    res.json({ ok: true, received: evName });
  } catch (e) {
    console.error('Razorpay webhook error:', e.message);
    res.status(500).json({ error: 'Webhook processing error' });
  }
});

module.exports = router;
