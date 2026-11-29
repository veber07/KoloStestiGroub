const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
const express = require('express');
const swagger = require('swagger-ui-dist');
const db = require('./database/db');
const paymentRoutes = require('./routes/payments');
const mountDocs = require('../docs/swagger');

const port = Number(process.env.PORT || 4000);
const gatewayUrl = new URL(process.env.GATEWAY_URL || 'http://localhost:' + port).origin;
const wheelUrl = new URL(process.env.WHEEL_URL || 'http://localhost:3000').origin;
const secret = process.env.WEBHOOK_SECRET;
if (!secret) throw new Error('Nastavte WEBHOOK_SECRET v .env.');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use(paymentRoutes(wheelUrl, gatewayUrl, secret));
app.get('/api/webhooks/logs', (req, res) => {
  const entries = db.prepare(`
    SELECT webhook_logs.*, payments.order_id
    FROM webhook_logs JOIN payments USING (transaction_id) ORDER BY webhook_logs.id DESC
  `).all();
  res.set('Cache-Control', 'no-store').json(entries.map((entry) => ({
    ...entry, payload: JSON.parse(entry.payload), delivered: Boolean(entry.delivered)
  })));
});
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));
app.get('/', (req, res) => res.redirect('/dashboard'));
mountDocs(app, express, swagger, require('yaml'), 'gateway');
app.use(express.static(path.join(__dirname, 'public')));

app.use((req, res) => res.status(404).json({ error: 'Stránka nebo rozhraní neexistuje.' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error(error);
  res.status(status).json({ error: status === 500 ? 'Vnitřní chyba serveru.' : 'Neplatný HTTP požadavek.' });
});

app.listen(port, () => console.log('Platební brána běží na ' + gatewayUrl));
