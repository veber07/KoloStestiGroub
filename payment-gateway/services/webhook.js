const { createHmac } = require('node:crypto');
const db = require('../database/db');

async function sendWebhook(payment, secret) {
  const body = JSON.stringify({
    event: payment.status === 'PAID' ? 'payment.completed' : 'payment.failed',
    transaction_id: payment.transaction_id,
    order_id: payment.order_id,
    status: payment.status,
    paid_at: payment.paid_at
  });
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  const sentAt = new Date().toISOString();
  let httpStatus = null;
  let error = null;
  let delivered = false;
  try {
    const response = await fetch(payment.callback_url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': signature },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(5000)
    });
    httpStatus = response.status;
    delivered = response.ok;
    if (!delivered) error = 'Příjemce webhook odmítl.';
    if (response.body) await response.body.cancel().catch(() => {});
  } catch {
    error = 'Kolo štěstí neodpovědělo.';
  }
  db.prepare(`
    INSERT INTO webhook_logs (transaction_id, sent_at, payload, http_status, delivered, error)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(payment.transaction_id, sentAt, body, httpStatus, Number(delivered), error);
  return delivered;
}

module.exports = sendWebhook;
