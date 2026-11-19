const express = require("express");
const { randomUUID, randomBytes, randomInt, argon2, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const { db } = require("../db");
const { atomic, requireInput, email, token, hash, field, loyaltyBalance, addLoyalty } = require("../store");

const router = express.Router();
const meRoutes = express.Router();
const derive = promisify(argon2);
const sessionMs = 7 * 24 * 60 * 60 * 1000;
const cookie = { httpOnly: true, secure: true, sameSite: "strict", path: "/api" };
const resetUrl = process.env.RESET_EMAIL_WEBHOOK_URL;
const resetSecret = process.env.RESET_EMAIL_WEBHOOK_SECRET;
if (resetUrl && (!resetSecret || new URL(resetUrl).protocol !== "https:")){
  throw new Error("Password reset mail requires an HTTPS webhook and a bearer secret.");
}

db.exec(`
  CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS customer_sessions (
    token_hash TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id),
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS customer_sessions_owner ON customer_sessions(customer_id);
  CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL REFERENCES customers(id),
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS password_resets_owner ON password_resets(customer_id);
  CREATE TABLE IF NOT EXISTS customer_orders (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    customer_id TEXT NOT NULL REFERENCES customers(id)
  );
  CREATE INDEX IF NOT EXISTS customer_orders_owner ON customer_orders(customer_id);
`);

function requireOrigin(req, res, next){
  if (req.get("origin") !== req.app.locals.siteOrigin) return res.sendStatus(403);
  return next();
}

function sessionHash(req){
  const match = req.get("cookie")?.match(/(?:^|;\s*)alt_customer=([\w-]{43})(?:;|$)/);
  return match ? hash(match[1]) : null;
}

function currentCustomer(req){
  return db.prepare(`SELECT customers.id, customers.name, customers.email FROM customer_sessions
    JOIN customers ON customers.id = customer_id WHERE token_hash = ? AND expires_at > ?`).get(sessionHash(req), Date.now());
}

function setSession(req, res, id){
  const raw = token();
  atomic(() => {
    db.prepare("DELETE FROM customer_sessions WHERE expires_at <= ? OR token_hash = ?").run(Date.now(), sessionHash(req));
    db.prepare("INSERT INTO customer_sessions VALUES (?,?,?)").run(hash(raw), id, Date.now() + sessionMs);
  });
  res.cookie("alt_customer", raw, { ...cookie, maxAge: sessionMs });
}

function passwordInput(value, min){
  requireInput(typeof value === "string" && value.length >= min && value.length <= 256, "Invalid password.");
  return value;
}

function digest(password, nonce){
  return derive("argon2id", { message: Buffer.from(password), nonce, parallelism: 1, tagLength: 32, memory: 19456, passes: 2 });
}

async function passwordHash(password){
  const nonce = randomBytes(16);
  const tag = await digest(password, nonce);
  return nonce.toString("hex") + ":" + tag.toString("hex");
}

router.post("/signup", requireOrigin, async (req, res, next) => {
  try {
    const address = email(req.body?.email);
    const name = field(req.body?.name, 120, "name");
    const hashValue = await passwordHash(passwordInput(req.body?.password, 12));
    const id = randomUUID();
    const inserted = db.prepare("INSERT OR IGNORE INTO customers VALUES (?,?,?,?)").run(id, name, address, hashValue);
    requireInput(inserted.changes === 1, "Could not create account.", 409);
    setSession(req, res, id);
    return res.status(201).json({ ok: true, customer: { id, name, email: address } });
  } catch (error){ return next(error); }
});

router.post("/login", requireOrigin, async (req, res, next) => {
  try {
    const address = email(req.body?.email);
    const password = passwordInput(req.body?.password, 1);
    const user = db.prepare("SELECT * FROM customers WHERE email = ?").get(address);
    const [salt, expected] = user?.password_hash.split(":") ?? ["0".repeat(32), "0".repeat(64)];
    const matches = timingSafeEqual(await digest(password, Buffer.from(salt, "hex")), Buffer.from(expected, "hex"));
    const current = user && db.prepare("SELECT password_hash FROM customers WHERE id = ?").get(user.id);
    requireInput(user && matches && current?.password_hash === user.password_hash, "Invalid credentials.", 401);
    setSession(req, res, user.id);
    return res.json({ ok: true, customer: { id: user.id, name: user.name, email: user.email } });
  } catch (error){ return next(error); }
});

router.post("/logout", requireOrigin, (req, res) => {
  db.prepare("DELETE FROM customer_sessions WHERE token_hash = ?").run(sessionHash(req));
  res.clearCookie("alt_customer", cookie).json({ ok: true });
});

async function sendReset(address, url, digestValue){
  try {
    const response = await fetch(resetUrl, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { authorization: "Bearer " + resetSecret, "content-type": "application/json" },
      body: JSON.stringify({ to: address, resetUrl: url }),
    });
    if (!response.ok) throw new Error("Email delivery failed.");
  } catch {
    db.prepare("DELETE FROM password_resets WHERE token_hash = ?").run(digestValue);
    console.error("Password reset email delivery failed.");
  }
}

router.post("/password-reset", requireOrigin, (req, res) => {
  const address = email(req.body?.email);
  if (!resetUrl) return res.status(503).json({ ok: false, error: "Password reset email is unavailable." });
  const user = db.prepare("SELECT id FROM customers WHERE email = ?").get(address);
  const now = Date.now();
  db.prepare("DELETE FROM password_resets WHERE expires_at <= ?").run(now);
  const outstanding = user && db.prepare("SELECT COUNT(*) AS count FROM password_resets WHERE customer_id = ?").get(user.id).count;
  if (user && outstanding < 3){
    const raw = token();
    const digestValue = hash(raw);
    db.prepare("INSERT INTO password_resets VALUES (?,?,?)").run(digestValue, user.id, now + 20 * 60000);
    const url = new URL("/account.html", req.app.locals.siteOrigin);
    url.hash = new URLSearchParams({ reset_token: raw });
    void sendReset(address, url.href, digestValue).catch(() => console.error("Could not clean up password reset."));
  }
  return res.status(202).json({ ok: true });
});

router.post("/password-reset/confirm", requireOrigin, async (req, res, next) => {
  try {
    const raw = req.body?.token;
    requireInput(typeof raw === "string" && /^[\w-]{43}$/.test(raw), "Invalid or expired reset token.");
    const digestValue = hash(raw);
    const password = passwordInput(req.body?.password, 12);
    const lookup = db.prepare("SELECT customer_id FROM password_resets WHERE token_hash = ? AND expires_at > ?");
    requireInput(lookup.get(digestValue, Date.now()), "Invalid or expired reset token.");
    const newHash = await passwordHash(password);
    atomic(() => {
      const reset = lookup.get(digestValue, Date.now());
      requireInput(reset, "Invalid or expired reset token.");
      db.prepare("UPDATE customers SET password_hash = ? WHERE id = ?").run(newHash, reset.customer_id);
      db.prepare("DELETE FROM password_resets WHERE customer_id = ?").run(reset.customer_id);
      db.prepare("DELETE FROM customer_sessions WHERE customer_id = ?").run(reset.customer_id);
    });
    return res.json({ ok: true });
  } catch (error){ return next(error); }
});

meRoutes.get("/me", (req, res) => {
  const customer = currentCustomer(req);
  requireInput(customer, "Sign in required.", 401);
  res.json({ ok: true, customer });
});

meRoutes.get("/me/orders", (req, res) => {
  const customer = currentCustomer(req);
  requireInput(customer, "Sign in required.", 401);
  const offset = Number(req.query.offset ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0, "Invalid offset.");
  const rows = db.prepare(`SELECT orders.*, w.status AS wallet_status FROM customer_orders JOIN orders ON orders.id = customer_orders.order_id
    LEFT JOIN wallet_payments w ON w.order_id = orders.id
    WHERE customer_id = ? ORDER BY created_at DESC, orders.id LIMIT 100 OFFSET ?`).all(customer.id, offset);
  const orders = rows.map(row => ({ ...JSON.parse(row.details), orderId: row.id, status: row.status,
    total: row.total_minor / 100, paymentMethod: row.payment_method, paymentStatus: row.wallet_status === "pending" ? "pending-verification" : row.payment_status, createdAt: row.created_at }));
  res.json({ ok: true, orders });
});

const day = 86400000;
const returnWindow = 14 * day;
const rewards = [
  { weight: 45, type: "percentage", value: 5, days: 30 },
  { weight: 25, type: "percentage", value: 10, days: 30, minimum: 100000, cap: 100000 },
  { weight: 10, type: "percentage", value: 15, days: 20, minimum: 200000, cap: 150000 },
  { weight: 4, type: "percentage", value: 20, days: 14, minimum: 300000, cap: 200000 },
  { weight: 6, type: "free-shipping", value: 0, days: 21 },
  { weight: 6, type: "coins", value: 100 },
  { weight: 2, type: "coins", value: 500 },
  { weight: 2, type: "nothing", value: 0 },
];

function signedIn(req){
  const customer = currentCustomer(req);
  requireInput(customer, "Sign in required.", 401);
  return customer;
}

meRoutes.get("/me/loyalty", (req, res) => {
  const customer = signedIn(req);
  const history = db.prepare("SELECT order_id AS orderId, kind, points FROM loyalty_ledger WHERE customer_id = ? ORDER BY rowid DESC LIMIT 100").all(customer.id);
  res.json({ ok: true, points: loyaltyBalance(customer.id), history });
});

meRoutes.get("/me/scratch-cards", (req, res) => {
  const customer = signedIn(req);
  const cards = db.prepare(`SELECT s.order_id AS orderId, d.delivered_at + ? AS availableAt, s.result,
      (o.status = 'delivered' AND o.payment_status = 'paid' AND (r.status IS NULL OR r.status = 'rejected')) AS eligible
    FROM scratch_cards s JOIN delivery_receipts d USING(order_id) JOIN orders o ON o.id = s.order_id
    LEFT JOIN return_requests r USING(order_id)
    WHERE s.customer_id = ? ORDER BY d.delivered_at DESC LIMIT 100`).all(returnWindow, customer.id)
    .map(card => ({ ...card, eligible: Boolean(card.eligible) && Date.now() > card.availableAt && !card.result, result: JSON.parse(card.result) }));
  res.json({ ok: true, cards });
});

meRoutes.post("/me/scratch-cards/:orderId/claim", requireOrigin, (req, res) => {
  const customer = signedIn(req);
  const result = atomic(() => {
    const card = db.prepare(`SELECT s.result, d.delivered_at, o.status, o.payment_status, r.status AS return_status
      FROM scratch_cards s JOIN delivery_receipts d USING(order_id) JOIN orders o ON o.id = s.order_id
      LEFT JOIN return_requests r USING(order_id)
      WHERE s.order_id = ? AND s.customer_id = ?`).get(req.params.orderId, customer.id);
    requireInput(card, "Scratch card not found.", 404);
    if (card.result) return JSON.parse(card.result);
    requireInput(card.status === "delivered" && card.payment_status === "paid" &&
      Date.now() - card.delivered_at > returnWindow &&
      (!card.return_status || card.return_status === "rejected"), "Scratch card is not claimable.", 409);
    let draw = randomInt(100);
    const reward = rewards.find(item => (draw -= item.weight) < 0);
    const prize = { type: reward.type, value: reward.value };
    if (reward.days){
      prize.code = "REWARD-" + randomBytes(12).toString("hex").toUpperCase();
      prize.expiry = Date.now() + reward.days * day;
      db.prepare(`INSERT INTO coupons(code,type,value,min_purchase,max_discount,expires_at,usage_limit,customer_id)
        VALUES (?,?,?,?,?,?,1,?)`).run(prize.code, prize.type, prize.value, reward.minimum ?? 0, reward.cap ?? null, prize.expiry, customer.id);
    } else if (reward.type === "coins"){
      addLoyalty(req.params.orderId, customer.id, "scratch", reward.value);
    }
    db.prepare("UPDATE scratch_cards SET result = ? WHERE order_id = ?").run(JSON.stringify(prize), req.params.orderId);
    return prize;
  });
  res.json({ ok: true, result });
});

meRoutes.get("/me/returns", (req, res) => {
  const customer = signedIn(req);
  const returns = db.prepare("SELECT order_id AS orderId, reason, status, created_at AS createdAt FROM return_requests WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100").all(customer.id);
  res.json({ ok: true, returns });
});

meRoutes.post("/me/orders/:orderId/return", requireOrigin, (req, res) => {
  const customer = signedIn(req);
  const reason = field(req.body?.reason, 1000, "return reason");
  atomic(() => {
    const order = db.prepare(`SELECT status, payment_status, delivered_at FROM customer_orders JOIN orders ON orders.id = order_id
      JOIN delivery_receipts USING(order_id) WHERE order_id = ? AND customer_id = ?`).get(req.params.orderId, customer.id);
    requireInput(order, "Order not found.", 404);
    requireInput(order.status === "delivered" && order.payment_status === "paid" &&
      Date.now() - order.delivered_at <= returnWindow, "Order is not eligible for return.", 409);
    const insert = db.prepare("INSERT OR IGNORE INTO return_requests(order_id,customer_id,reason,created_at) VALUES (?,?,?,?)")
      .run(req.params.orderId, customer.id, reason, Date.now());
    requireInput(insert.changes === 1, "Return already requested.", 409);
  });
  res.status(201).json({ ok: true });
});

module.exports = { customerRoutes: router, meRoutes, currentCustomer, requireOrigin };
