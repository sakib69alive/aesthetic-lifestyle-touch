const express = require("express");
const { scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const { db } = require("../db");
const { atomic, requireInput, field, email, token, hash } = require("../store");

const router = express.Router();
const derive = promisify(scrypt);
const cookie = "alt_admin";
const sessionMs = 8 * 60 * 60 * 1000;
const lockMs = 15 * 60 * 1000;
const configuredEmail = process.env.ADMIN_EMAIL;
const configuredHash = process.env.ADMIN_PASSWORD_HASH;
const passwordFormat = /^[a-f0-9]{32}:[a-f0-9]{128}$/;

if (configuredEmail || configuredHash){
  if (!configuredEmail || !passwordFormat.test(configuredHash || "")) throw new Error("Invalid admin configuration.");
  const address = email(configuredEmail);
  atomic(() => {
    const existing = db.prepare("SELECT id,password_hash FROM admin_users WHERE email = ?").get(address);
    if (existing?.password_hash === configuredHash) return;
    if (existing) {
      db.prepare("UPDATE admin_users SET password_hash = ? WHERE id = ?").run(configuredHash, existing.id);
      db.prepare("DELETE FROM admin_sessions WHERE user_id = ?").run(existing.id);
    } else {
      db.prepare("INSERT INTO admin_users (email,password_hash) VALUES (?,?)").run(address, configuredHash);
    }
  });
}

const cookieOptions = { httpOnly: true, secure: true, sameSite: "strict", path: "/api/admin" };
function sessionHash(req){
  const match = req.get("cookie")?.match(/(?:^|;\s*)alt_admin=([\w-]{43})(?:;|$)/);
  return match ? hash(match[1]) : null;
}

function requireOrigin(req, res, next){
  if (req.get("origin") !== req.app.locals.siteOrigin) return res.sendStatus(403);
  return next();
}

router.post("/login", requireOrigin, async (req, res, next) => {
  try {
    const address = email(req.body?.email);
    field(req.body?.password, 256, "password");
    const current = db.prepare("SELECT * FROM admin_lockouts WHERE email = ?").get(address);
    if (current?.failures >= 5 && current.expires_at > Date.now()) return res.sendStatus(429);
    const user = db.prepare("SELECT * FROM admin_users WHERE email = ?").get(address);
    const [salt, expected] = user?.password_hash?.split(":") || ["0".repeat(32), "0".repeat(128)];
    const actual = await derive(req.body.password, Buffer.from(salt, "hex"), 64);
    const matches = timingSafeEqual(actual, Buffer.from(expected, "hex"));
    if (!user || !matches) {
      const now = Date.now();
      db.prepare("DELETE FROM admin_lockouts WHERE expires_at <= ?").run(now);
      db.prepare(`INSERT INTO admin_lockouts VALUES (?,1,?)
        ON CONFLICT(email) DO UPDATE SET failures = failures + 1,
        expires_at = CASE WHEN failures = 4 THEN excluded.expires_at ELSE expires_at END`).run(address, now + lockMs);
      return res.status(401).json({ ok: false, error: "Invalid credentials." });
    }
    const fresh = db.prepare("SELECT password_hash FROM admin_users WHERE id = ?").get(user.id);
    if (fresh?.password_hash !== user.password_hash) return res.sendStatus(401);
    const raw = token();
    atomic(() => {
      db.prepare("DELETE FROM admin_lockouts WHERE email = ?").run(address);
      db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ? OR token_hash = ?").run(Date.now(), sessionHash(req));
      db.prepare("INSERT INTO admin_sessions VALUES (?,?,?)").run(hash(raw), user.id, Date.now() + sessionMs);
    });
    return res.cookie(cookie, raw, { ...cookieOptions, maxAge: sessionMs }).json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

router.use((req, res, next) => {
  const session = db.prepare("SELECT user_id FROM admin_sessions WHERE token_hash = ? AND expires_at > ?").get(sessionHash(req), Date.now());
  if (!session) return res.sendStatus(401);
  return next();
});

router.post("/logout", requireOrigin, (req, res) => {
  db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(sessionHash(req));
  return res.clearCookie(cookie, cookieOptions).json({ ok: true });
});

router.get("/orders", (req, res) => {
  const offset = Number(req.query.offset ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0, "Invalid offset.");
  const rows = db.prepare("SELECT id, status, total_minor, payment_method, payment_status, details, created_at FROM orders ORDER BY created_at DESC, id LIMIT 100 OFFSET ?").all(offset);
  const orders = rows.map(({ id, status, total_minor, payment_method, payment_status, details, created_at }) =>
    ({ ...JSON.parse(details), id, orderId: id, status, total: total_minor / 100, paymentMethod: payment_method, paymentStatus: payment_status, createdAt: created_at }));
  return res.json({ ok: true, orders });
});

router.get("/tickets", (req, res) => {
  const offset = Number(req.query.offset ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0, "Invalid offset.");
  const tickets = db.prepare("SELECT * FROM tickets ORDER BY created_at DESC, id LIMIT 100 OFFSET ?").all(offset);
  return res.json({ ok: true, tickets });
});

const progression = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["packed", "cancelled"],
  packed: ["shipped", "cancelled"],
  shipped: ["out-for-delivery"],
  "out-for-delivery": ["delivered"],
  delivered: ["returned"],
};

router.patch("/orders/:id/status", requireOrigin, (req, res) => {
  const status = field(req.body?.status, 32, "order status");
  atomic(() => {
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(req.params.id);
    requireInput(order, "Order not found.", 404);
    if (order.status === status) return;
    const activePayment = db.prepare("SELECT 1 FROM order_payments WHERE order_id = ?").get(order.id);
    requireInput(progression[order.status]?.includes(status), "Invalid status transition.", 409);
    if (order.payment_method === "online" && order.payment_status !== "paid"){
      requireInput(status === "cancelled" && !activePayment, "Payment must be resolved first.", 409);
    }
    requireInput(status !== "cancelled" || order.payment_status !== "paid", "Resolve the refund before cancellation.", 409);
    if (status === "cancelled"){
      const restock = db.prepare("UPDATE inventory SET stock = stock + ? WHERE product_id = ?");
      for (const line of JSON.parse(order.details).items) restock.run(line.qty, line.productId);
    }
    db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(status, order.id);
  });
  return res.json({ ok: true, status });
});
module.exports = router;
