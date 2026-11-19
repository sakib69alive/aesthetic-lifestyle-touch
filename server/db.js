/* Persistent store data. The database path must be private to the API. */
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");

const db = new DatabaseSync(process.env.DATABASE_PATH || path.join(__dirname, "payments.sqlite"));

db.exec(`
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    status_token_hash TEXT NOT NULL,
    total_minor INTEGER NOT NULL CHECK(total_minor > 0),
    status TEXT NOT NULL DEFAULT 'pending',
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'unpaid',
    details TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_items (
    order_id TEXT NOT NULL REFERENCES orders(id),
    line_number INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    color TEXT NOT NULL,
    size TEXT NOT NULL,
    unit_minor INTEGER NOT NULL CHECK(unit_minor >= 0),
    PRIMARY KEY(order_id, line_number)
  );
  CREATE TABLE IF NOT EXISTS tickets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS transactions (
    tran_id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT NOT NULL DEFAULT 'BDT',
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    val_id TEXT,
    card_type TEXT,
    bank_tran_id TEXT,
    purpose TEXT NOT NULL DEFAULT 'order',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);

db.exec("BEGIN IMMEDIATE");
try {
  if (!db.prepare("PRAGMA table_info(tickets)").all().some(column => column.name === "status")){
    db.exec("ALTER TABLE tickets ADD COLUMN status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed'))");
  }
  db.exec("COMMIT");
} catch (error){
  db.exec("ROLLBACK");
  throw error;
}

function insertTransaction(row){
  const now = Date.now();
  db.prepare(`
    INSERT INTO transactions (tran_id, order_id, amount, currency, customer_name, customer_email, customer_phone, purpose, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(row.tranId, row.orderId, row.amount, row.currency || "BDT", row.customerName || "", row.customerEmail || "", row.customerPhone || "", row.purpose || "order", now, now);
}

function getTransaction(tranId){
  return db.prepare(`SELECT * FROM transactions WHERE tran_id = ?`).get(tranId) || null;
}

function markTransactionStatus(tranId, status, extra){
  const t = getTransaction(tranId);
  if (!t) return null;
  db.prepare(`
    UPDATE transactions SET status = ?, val_id = ?, card_type = ?, bank_tran_id = ?, updated_at = ?
    WHERE tran_id = ? AND status = 'pending'
  `).run(status, extra?.valId || t.val_id, extra?.cardType || t.card_type, extra?.bankTranId || t.bank_tran_id, Date.now(), tranId);
  return getTransaction(tranId);
}

module.exports = { db, insertTransaction, getTransaction, markTransactionStatus };
