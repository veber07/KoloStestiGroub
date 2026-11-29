const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const db = new DatabaseSync(process.env.DB_PATH || path.join(__dirname, 'gateway.sqlite'));
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS payments (
    transaction_id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL CHECK (user_id > 0),
    amount INTEGER NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL CHECK (currency = 'CZK'),
    credits_to_add INTEGER NOT NULL CHECK (credits_to_add > 0),
    callback_url TEXT NOT NULL,
    return_url TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'FAILED')),
    paid_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK ((status = 'PAID') = (paid_at IS NOT NULL))
  ) STRICT;

  CREATE TABLE IF NOT EXISTS webhook_logs (
    id INTEGER PRIMARY KEY,
    transaction_id TEXT NOT NULL REFERENCES payments(transaction_id),
    sent_at TEXT NOT NULL,
    payload TEXT NOT NULL,
    http_status INTEGER,
    delivered INTEGER NOT NULL CHECK (delivered IN (0, 1)),
    error TEXT
  ) STRICT;
`);

module.exports = db;
