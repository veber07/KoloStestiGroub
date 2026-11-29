const express = require('express');
const { randomUUID } = require('node:crypto');
const { db } = require('../database/db');
const { requireUser } = require('./auth');

const packages = [
  { id: '100', amount: 50, currency: 'CZK', credits: 100 },
  { id: '250', amount: 100, currency: 'CZK', credits: 250 },
  { id: '600', amount: 200, currency: 'CZK', credits: 600 }
];

function shopRoutes(wheelUrl, gatewayUrl) {
  const router = express.Router();
  router.get('/packages', (req, res) => res.json(packages));

  router.post('/order', requireUser, async (req, res) => {
    const pack = packages.find(({ id }) => id === req.body?.package_id);
    if (!pack) return res.status(400).json({ error: 'Vyberte platný balíček kreditů.' });

    const orderId = 'ord_' + randomUUID();
    db.prepare('INSERT INTO orders (order_id, user_id, amount, currency, credits) VALUES (?, ?, ?, ?, ?)')
      .run(orderId, req.user.id, pack.amount, pack.currency, pack.credits);

    let payment;
    try {
      const response = await fetch(gatewayUrl + '/api/payments/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: orderId,
          user_id: req.user.id,
          amount: pack.amount,
          currency: pack.currency,
          credits_to_add: pack.credits,
          callback_url: wheelUrl + '/api/webhooks/payment',
          return_url: wheelUrl + '/shop?order=' + orderId
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000)
      });
      if (response.status !== 201) throw new Error('Brána nepotvrdila vytvoření platby.');
      payment = await response.json();
      if (!/^tx_[a-zA-Z0-9_-]+$/.test(payment?.transaction_id)
          || payment.payment_url !== gatewayUrl + '/pay/' + payment.transaction_id) {
        throw new Error('Brána vrátila neplatné údaje o platbě.');
      }
    } catch (error) {
      console.error('Založení platby selhalo:', error.message);
      db.prepare("UPDATE orders SET status = 'FAILED' WHERE order_id = ? AND status = 'PENDING'").run(orderId);
      return res.status(502).json({ error: 'Brána je nedostupná nebo platbu nevytvořila. Zkuste to později.' });
    }

    db.prepare('UPDATE orders SET transaction_id = ? WHERE order_id = ?').run(payment.transaction_id, orderId);
    res.status(201).json({ order_id: orderId, ...payment });
  });

  router.get('/orders', requireUser, (req, res) => {
    const orders = db.prepare(`
      SELECT order_id, transaction_id, amount, currency, credits, status, created_at
      FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC
    `);
    res.json(orders.all(req.user.id));
  });
  return router;
}

module.exports = shopRoutes;
