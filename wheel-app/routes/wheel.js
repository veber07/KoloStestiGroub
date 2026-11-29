const express = require('express');
const { randomInt } = require('node:crypto');
const { db, transaction } = require('../database/db');

const router = express.Router();
const cost = 10;
const rewards = [0, 5, 0, 10, 5, 20, 0, 50];
const getCredits = db.prepare('SELECT credits FROM users WHERE id = ?');
const updateCredits = db.prepare('UPDATE users SET credits = ? WHERE id = ?');
const insertSpin = db.prepare('INSERT INTO spins (user_id, cost, reward) VALUES (?, ?, ?)');

router.get('/config', (req, res) => res.json({ cost, rewards }));

router.post('/spin', (req, res) => {
  const userId = req.user.id;
  const result = transaction(() => {
    const { credits } = getCredits.get(userId);
    if (credits < cost) return null;
    const segment = randomInt(rewards.length);
    const reward = rewards[segment];
    const balance = credits - cost + reward;
    updateCredits.run(balance, userId);
    insertSpin.run(userId, cost, reward);
    return { segment, cost, reward, credits: balance };
  });
  if (!result) return res.status(409).json({ error: 'Na zatočení potřebujete alespoň 10 kreditů.' });
  res.json(result);
});

router.get('/history', (req, res) => {
  const spins = db.prepare('SELECT id, cost, reward, created_at FROM spins WHERE user_id = ? ORDER BY id DESC');
  res.json(spins.all(req.user.id));
});

module.exports = router;
