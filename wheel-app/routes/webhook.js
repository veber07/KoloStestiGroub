const { createHmac, timingSafeEqual } = require('node:crypto');
const express = require('express');
const { db, transaction } = require('../database/db');

function webhookRoute(secret) {
  const router = express.Router();

  // Parsujeme JSON až po ověření podpisu nad původními bajty.
  router.post('/payment', express.raw({ type: 'application/json', limit: '16kb', inflate: false }), (req, res) => {
    const signature = req.get('X-Webhook-Signature') || '';
    const raw = req.body;
    const expected = createHmac('sha256', secret).update(raw || Buffer.alloc(0)).digest();
    if (!/^[a-f0-9]{64}$/i.test(signature)
        || !timingSafeEqual(expected, Buffer.from(signature, 'hex'))) {
      return res.status(401).json({ error: 'Neplatný nebo chybějící podpis webhooku.' });
    }
    if (!raw) return res.status(415).json({ error: 'Webhook očekává application/json.' });

    let payload;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Neplatné JSON tělo webhooku.' });
    }
    const { event, order_id, transaction_id, status, paid_at } = payload ?? {};
    const paid = status === 'PAID' && event === 'payment.completed'
      && typeof paid_at === 'string' && Number.isFinite(Date.parse(paid_at));
    const failed = status === 'FAILED' && event === 'payment.failed' && paid_at === null;
    if (typeof order_id !== 'string' || !order_id || typeof transaction_id !== 'string'
        || !transaction_id || (!paid && !failed)) {
      return res.status(400).json({ error: 'Neplatný obsah webhooku.' });
    }

    const result = transaction(() => {
      const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(order_id);
      if (!order) return { code: 404, error: 'Objednávka neexistuje.' };
      if (order.transaction_id !== transaction_id) return { code: 409, error: 'ID transakce nesouhlasí.' };
      if (order.status === status) return { code: 200, received: true };
      if (order.status !== 'PENDING') return { code: 409, error: 'Objednávka už je uzavřená.' };

      db.prepare('UPDATE orders SET status = ? WHERE order_id = ?').run(status, order_id);
      if (paid) db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(order.credits, order.user_id);
      return { code: 200, received: true };
    });
    const { code, ...body } = result;
    res.status(code).json(body);
  });
  return router;
}

module.exports = webhookRoute;
