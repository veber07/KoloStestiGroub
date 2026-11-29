const express = require('express');
const { randomUUID } = require('node:crypto');
const db = require('../database/db');
const sendWebhook = require('../services/webhook');

const getPayment = db.prepare('SELECT * FROM payments WHERE transaction_id = ?');
const setResult = db.prepare(`
  UPDATE payments SET status = ?, paid_at = ?
  WHERE transaction_id = ? AND status = 'PENDING' RETURNING *
`);
const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

function paymentRoutes(wheelUrl, gatewayUrl, secret) {
  const router = express.Router();

  router.post('/api/payments/init', (req, res) => {
    const { order_id, user_id, amount, currency, credits_to_add, callback_url, return_url } = req.body ?? {};
    if (typeof order_id !== 'string' || !/^ord_[a-zA-Z0-9_-]{1,80}$/.test(order_id)
        || !positiveInteger(user_id) || !positiveInteger(amount)
        || currency !== 'CZK' || !positiveInteger(credits_to_add)) {
      return res.status(400).json({ error: 'Neplatné údaje objednávky.' });
    }
    // Přesná shoda adres omezuje cíle webhooku i přesměrování prohlížeče.
    if (callback_url !== wheelUrl + '/api/webhooks/payment'
        || return_url !== wheelUrl + '/shop?order=' + order_id) {
      return res.status(400).json({ error: 'Adresa webhooku nebo návratu není povolená.' });
    }

    const transactionId = 'tx_' + randomUUID();
    const result = db.prepare(`
      INSERT INTO payments (transaction_id, order_id, user_id, amount, currency, credits_to_add, callback_url, return_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(order_id) DO NOTHING
    `).run(transactionId, order_id, user_id, amount, currency, credits_to_add, callback_url, return_url);
    if (!result.changes) return res.status(409).json({ error: 'Platba pro tuto objednávku už existuje.' });
    res.status(201).json({ transaction_id: transactionId, payment_url: gatewayUrl + '/pay/' + transactionId });
  });

  router.get('/pay/:transaction_id', (req, res) => {
    const payment = getPayment.get(req.params.transaction_id);
    if (!payment) return res.status(404).json({ error: 'Transakce neexistuje.' });
    const deliveryFailed = db.prepare(`
      SELECT 1 FROM webhook_logs WHERE transaction_id = ? AND delivered = 0
    `).get(payment.transaction_id);
    res.set('Cache-Control', 'no-store').type('html').send(paymentPage(payment, deliveryFailed));
  });

  for (const [action, status] of Object.entries({ complete: 'PAID', cancel: 'FAILED', fail: 'FAILED' })) {
    router.post('/api/payments/:transaction_id/' + action, async (req, res) => {
      const id = req.params.transaction_id;
      const paidAt = status === 'PAID' ? new Date().toISOString() : null;
      // Podmíněný zápis zajistí, že jen první akce odešle webhook.
      const payment = setResult.get(status, paidAt, id);
      if (!payment) {
        return getPayment.get(id)
          ? res.status(409).json({ error: 'Platba už byla ukončena.' })
          : res.status(404).json({ error: 'Transakce neexistuje.' });
      }
      const delivered = await sendWebhook(payment, secret);
      if (!delivered) {
        return res.redirect(303, '/pay/' + id);
      }
      res.redirect(303, payment.return_url);
    });
  }
  return router;
}

function paymentPage(payment, deliveryFailed) {
  const { transaction_id, order_id, amount, credits_to_add, status, return_url } = payment;
  const formattedAmount = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK' }).format(amount);
  const states = { PENDING: 'Čeká na platbu', PAID: 'Zaplaceno', FAILED: 'Neúspěšná nebo zrušená platba' };
  const prefix = '/api/payments/' + transaction_id;
  // ID mají omezenou abecedu. Návratová URL vzniká z pevné origin a ověřeného ID.
  return `<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Simulovaná platba</title>
  <link rel="stylesheet" href="/style.css">
</head>
<body>
  <header><a class="brand" href="/">Platební brána</a><a href="/dashboard">Historie webhooků</a></header>
  <main class="panel payment">
    <h1>Simulovaná platba</h1>
    <p>Školní simulace s virtuálními kredity.</p>
    <p class="amount">${formattedAmount}</p>
    <dl>
      <div><dt>Objednávka</dt><dd>${order_id}</dd></div>
      <div><dt>Transakce</dt><dd>${transaction_id}</dd></div>
      <div><dt>Kredity</dt><dd>${credits_to_add}</dd></div>
      <div><dt>Stav</dt><dd>${states[status]}</dd></div>
    </dl>
    ${deliveryFailed ? '<p class="warning" role="alert">Potvrzení se nepodařilo doručit do Kola štěstí.</p>' : ''}
    ${status === 'PENDING' ? `<form method="post" class="actions">
      <button formaction="${prefix}/complete">Zaplatit</button>
      <button class="secondary" formaction="${prefix}/cancel">Zrušit platbu</button>
      <button class="danger" formaction="${prefix}/fail">Simulovat chybu</button>
    </form>` : `<a class="button" href="${return_url}">Zpět do Kola štěstí</a>`}
  </main>
</body>
</html>`;
}

module.exports = paymentRoutes;
