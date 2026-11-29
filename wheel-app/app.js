const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
const express = require('express');
const session = require('express-session');
const swagger = require('swagger-ui-dist');
const { router: auth, requireUser } = require('./routes/auth');
const wheel = require('./routes/wheel');
const shopRoutes = require('./routes/shop');
const webhookRoute = require('./routes/webhook');
const mountDocs = require('../docs/swagger');

const port = Number(process.env.PORT || 3000);
const wheelUrl = new URL(process.env.WHEEL_URL || 'http://localhost:' + port).origin;
const gatewayUrl = new URL(process.env.GATEWAY_URL || 'http://localhost:4000').origin;
const { WEBHOOK_SECRET, SESSION_SECRET } = process.env;
if (!WEBHOOK_SECRET || !SESSION_SECRET) throw new Error('Nastavte WEBHOOK_SECRET a SESSION_SECRET v .env.');

const app = express();
app.disable('x-powered-by');
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api/webhooks', webhookRoute(WEBHOOK_SECRET));
app.use(express.json({ limit: '16kb' }));
app.use(session({
  name: 'wheel.sid',
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: wheelUrl.startsWith('https:'), maxAge: 8 * 60 * 60 * 1000 }
}));

app.use('/api/auth', auth);
app.get('/api/user', requireUser, (req, res) => res.json(req.user));
app.use('/api/wheel', requireUser, wheel);
app.use('/api/shop', shopRoutes(wheelUrl, gatewayUrl));
mountDocs(app, express, swagger, require('yaml'), 'wheel');
app.use(express.static(path.join(__dirname, 'public')));
app.get(['/shop', '/history'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.use((req, res) => res.status(404).json({ error: 'Stránka nebo rozhraní neexistuje.' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error(error);
  res.status(status).json({ error: status === 500 ? 'Vnitřní chyba serveru.' : 'Neplatný HTTP požadavek.' });
});

app.listen(port, () => console.log('Kolo štěstí běží na ' + wheelUrl));
