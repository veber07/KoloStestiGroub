const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../database/db');

const router = express.Router();
const findUser = db.prepare('SELECT id, username, credits FROM users WHERE id = ?');
const findByName = db.prepare('SELECT id, password_hash FROM users WHERE username = ?');
const insertUser = db.prepare(
  'INSERT INTO users (username, password_hash) VALUES (?, ?) ON CONFLICT(username) DO NOTHING'
);

function requireUser(req, res, next) {
  const user = req.session.userId && findUser.get(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Nejdřív se přihlaste.' });
  req.user = user;
  next();
}

function credentials(body) {
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = body?.password;
  if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)
      || typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
    return null;
  }
  return { username, password };
}

function startSession(req, userId) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = userId;
      req.session.save((error) => error ? reject(error) : resolve());
    });
  });
}

router.post('/register', async (req, res) => {
  const input = credentials(req.body);
  if (!input) {
    return res.status(400).json({
      error: 'Jméno musí mít 3 až 24 znaků (A–Z, číslice, _ nebo -). Heslo musí mít alespoň 8 znaků a nejvýše 72 bajtů.'
    });
  }
  const hash = await bcrypt.hash(input.password, 12);
  const result = insertUser.run(input.username, hash);
  if (!result.changes) return res.status(409).json({ error: 'Toto uživatelské jméno už existuje.' });
  await startSession(req, result.lastInsertRowid);
  res.status(201).json(findUser.get(result.lastInsertRowid));
});

router.post('/login', async (req, res) => {
  const input = credentials(req.body);
  if (!input) return res.status(400).json({ error: 'Zadejte platné uživatelské jméno a heslo.' });
  const user = findByName.get(input.username);
  if (!user || !(await bcrypt.compare(input.password, user.password_hash))) {
    return res.status(401).json({ error: 'Nesprávné uživatelské jméno nebo heslo.' });
  }
  await startSession(req, user.id);
  res.json(findUser.get(user.id));
});

router.post('/logout', (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('wheel.sid').json({ logged_out: true });
  });
});

module.exports = { router, requireUser };
