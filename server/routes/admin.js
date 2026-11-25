const express = require("express");
const { argon2, createHmac, timingSafeEqual, randomBytes } = require("node:crypto");
const { promisify } = require("node:util");
const { db } = require("../db");
const { atomic, requireInput, field, email, token, restockOrder, readProducts, releaseOrderBenefits, awardDelivery } = require("../store");

const { checkoutSettings, saveCheckoutSettings, wallets } = require("../checkout-settings");
const { notifyOrder } = require("../mail");
const { amount, productFields, insertProduct } = require("../catalog-write");
const { readMetadata } = require("../product-fields");
const router = express.Router();
const derive = promisify(argon2);
const cookie = "alt_admin";
const sessionMs = 8 * 60 * 60 * 1000;
const lockMs = 15 * 60 * 1000;
const envEmail = process.env.ADMIN_EMAIL ? email(process.env.ADMIN_EMAIL) : null;
const envHash = process.env.ADMIN_PASSWORD_HASH;
/* An email or password changed in Admin > Security is kept in the database and wins over .env, so it survives restarts. */
db.exec("CREATE TABLE IF NOT EXISTS admin_account (id INTEGER PRIMARY KEY CHECK (id = 1), email TEXT NOT NULL, password_hash TEXT NOT NULL, updated_at INTEGER NOT NULL)");
const override = () => db.prepare("SELECT email, password_hash FROM admin_account WHERE id = 1").get();
const adminEmail = () => override()?.email ?? envEmail;
const sessionSecret = process.env.SESSION_SECRET;
const passwordFormat = /^argon2id:[a-f0-9]{32}:[a-f0-9]{64}$/;

function sessionDigest(value){
  return createHmac("sha256", sessionSecret).update(value).digest("hex");
}

if (envEmail || envHash || override()){
  if (!(override() || (envEmail && passwordFormat.test(envHash || ""))) || !/^[a-fA-F0-9]{64}$/.test(sessionSecret || "")) throw new Error("Invalid admin configuration.");
  atomic(() => {
    const want = override() || { email: envEmail, password_hash: envHash };
    const existing = db.prepare("SELECT id,email,password_hash FROM admin_users ORDER BY id LIMIT 1").get();   // there is one admin
    if (!existing) { db.prepare("INSERT INTO admin_users (email,password_hash) VALUES (?,?)").run(want.email, want.password_hash); return; }
    if (existing.email === want.email && existing.password_hash === want.password_hash) return;
    if (existing.password_hash !== want.password_hash) db.prepare("DELETE FROM admin_sessions WHERE user_id = ?").run(existing.id);
    db.prepare("UPDATE admin_users SET email = ?, password_hash = ? WHERE id = ?").run(want.email, want.password_hash, existing.id);
  });
}

const cookieOptions = { httpOnly: true, secure: true, sameSite: "strict", path: "/api/admin" };
function sessionHash(req){
  const match = req.get("cookie")?.match(/(?:^|;\s*)alt_admin=([\w-]{43})(?:;|$)/);
  return match && adminEmail() ? sessionDigest(match[1]) : null;
}

function requireOrigin(req, res, next){
  if (req.get("origin") !== req.app.locals.siteOrigin) return res.sendStatus(403);
  return next();
}

router.post("/login", requireOrigin, async (req, res, next) => {
  try {
    if (!adminEmail()) return res.sendStatus(503);
    const address = email(req.body?.email);
    field(req.body?.password, 256, "password");
    const current = db.prepare("SELECT * FROM admin_lockouts WHERE email = ?").get(address);
    if (current?.failures >= 5 && current.expires_at > Date.now()) return res.sendStatus(429);
    const user = address === adminEmail() ? db.prepare("SELECT * FROM admin_users WHERE email = ?").get(address) : null;
    const [, salt, expected] = user?.password_hash?.split(":") || ["argon2id", "0".repeat(32), "0".repeat(64)];
    const actual = await derive("argon2id", {
      message: Buffer.from(req.body.password), nonce: Buffer.from(salt, "hex"),
      parallelism: 1, tagLength: 32, memory: 19456, passes: 2,
    });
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
      db.prepare("INSERT INTO admin_sessions VALUES (?,?,?)").run(sessionDigest(raw), user.id, Date.now() + sessionMs);
    });
    return res.cookie(cookie, raw, { ...cookieOptions, maxAge: sessionMs }).json({ ok: true });
  } catch (error) {
    return next(error);
  }
});

/* Development only: DEV_SKIP_ADMIN_LOGIN=1 in server/.env skips the sign-in. Ignored when NODE_ENV=production. */
const devSkip = process.env.DEV_SKIP_ADMIN_LOGIN === "1" && process.env.NODE_ENV !== "production";
if (devSkip) console.warn("[dev] Admin sign-in is SKIPPED (DEV_SKIP_ADMIN_LOGIN=1). Never enable this on a live site.");
router.get("/dev-skip", (req, res) => res.json({ ok: true, skip: devSkip }));   // lets the admin page skip its sign-in screen in development
router.use((req, res, next) => {
  if (devSkip) return next();
  const session =db.prepare("SELECT user_id FROM admin_sessions JOIN admin_users ON admin_users.id = user_id WHERE token_hash = ? AND expires_at > ? AND email = ?").get(sessionHash(req), Date.now(), adminEmail());
  if (!session) return res.sendStatus(401);
  return next();
});

router.post("/logout", requireOrigin, (req, res) => {
  db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").run(sessionHash(req));
  return res.clearCookie(cookie, cookieOptions).json({ ok: true });
});

/* ---------- the admin's own sign-in details ---------- */
const kdf = (password, nonce) => derive("argon2id", { message: Buffer.from(password), nonce, parallelism: 1, tagLength: 32, memory: 19456, passes: 2 });
async function passwordMatches(hash, password){
  const [, salt, expected] = String(hash).split(":");
  return timingSafeEqual(await kdf(password, Buffer.from(salt, "hex")), Buffer.from(expected, "hex"));
}
function saveAccount(addr, hash){
  db.prepare("INSERT INTO admin_account (id,email,password_hash,updated_at) VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET email = excluded.email, password_hash = excluded.password_hash, updated_at = excluded.updated_at").run(addr, hash, Date.now());
}
router.get("/account", (req, res) => res.json({ ok: true, email: adminEmail() }));
router.post("/account/email", requireOrigin, async (req, res, next) => {
  try {
    const newAddress = email(req.body?.email);
    const password = field(req.body?.password, 256, "current password");
    const user = db.prepare("SELECT * FROM admin_users WHERE email = ?").get(adminEmail());
    requireInput(user && await passwordMatches(user.password_hash, password), "Your current password is not correct.", 403);
    requireInput(newAddress !== user.email, "That is already your admin email.");
    atomic(() => { db.prepare("UPDATE admin_users SET email = ? WHERE id = ?").run(newAddress, user.id); saveAccount(newAddress, user.password_hash); db.prepare("DELETE FROM admin_lockouts").run(); });
    return res.json({ ok: true, email: newAddress });
  } catch (error) { return next(error); }
});
router.post("/account/password", requireOrigin, async (req, res, next) => {
  try {
    const current = field(req.body?.password, 256, "current password");
    const fresh = field(req.body?.newPassword, 256, "new password");
    requireInput(fresh.length >= 12, "The new password needs at least 12 characters.");
    requireInput(fresh !== current, "The new password must be different from the current one.");
    const user = db.prepare("SELECT * FROM admin_users WHERE email = ?").get(adminEmail());
    requireInput(user && await passwordMatches(user.password_hash, current), "Your current password is not correct.", 403);
    const salt = randomBytes(16), hash = "argon2id:" + salt.toString("hex") + ":" + (await kdf(fresh, salt)).toString("hex");
    atomic(() => { db.prepare("UPDATE admin_users SET password_hash = ? WHERE id = ?").run(hash, user.id); saveAccount(user.email, hash); db.prepare("DELETE FROM admin_sessions WHERE user_id = ?").run(user.id); });
    return res.clearCookie(cookie, cookieOptions).json({ ok: true });   // signed out everywhere: sign in again with the new password
  } catch (error) { return next(error); }
});

router.get("/orders", (req, res) => {
  const offset = Number(req.query.offset ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0, "Invalid offset.");
  const rows = db.prepare("SELECT orders.*, (SELECT customer_id FROM customer_orders WHERE order_id = orders.id) AS customer_id, w.reference AS wallet_reference, w.recipient AS wallet_recipient, w.sender AS wallet_sender, w.status AS wallet_status FROM orders LEFT JOIN wallet_payments w ON w.order_id = orders.id ORDER BY created_at DESC, id LIMIT 100 OFFSET ?").all(offset);
  const orders = rows.map(({ id, status, total_minor, payment_method, payment_status, details, created_at, client_ip, customer_id, wallet_reference, wallet_recipient, wallet_sender, wallet_status }) =>
    ({ ...JSON.parse(details), id, orderId: id, clientIp: client_ip, customerId: customer_id, status, total: total_minor / 100, paymentMethod: payment_method, paymentStatus: wallet_status === "pending" ? "pending-verification" : payment_status, createdAt: created_at,
      ...(wallet_status ? { wallet: { reference: wallet_reference, recipient: wallet_recipient, sender: wallet_sender, status: wallet_status } } : {}) }));
  return res.json({ ok: true, orders });
});

router.patch("/orders/:id/parcel", requireOrigin, (req, res) => {
  const tracking = field(req.body.trackingNumber, 100, "courier tracking number", true);
  const grams = req.body.weightGrams;
  requireInput(grams === null || (Number.isSafeInteger(grams) && grams > 0 && grams <= 1000000), "Enter a valid packed weight in grams.");
  const updated = db.prepare("UPDATE orders SET details = json_set(details, '$.trackingNumber', ?, '$.weightGrams', ?) WHERE id = ?")
    .run(tracking, grams, req.params.id);
  requireInput(updated.changes === 1, "Order not found.", 404);
  res.json({ ok: true });
});
router.get("/tickets", (req, res) => {
  const offset = Number(req.query.offset ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0, "Invalid offset.");
  const tickets = db.prepare("SELECT * FROM tickets ORDER BY created_at DESC, id LIMIT 100 OFFSET ?").all(offset);
  return res.json({ ok: true, tickets });
});

router.patch("/tickets/:id", requireOrigin, (req, res) => {
  const status = req.body?.status;
  requireInput(["open", "closed"].includes(status), "Invalid ticket status.");
  const changed = db.prepare("UPDATE tickets SET status = ? WHERE id = ?").run(status, req.params.id);
  requireInput(changed.changes === 1, "Ticket not found.", 404);
  res.json({ ok: true, status });
});

router.get("/customers", (req, res) => {
  const offset = Number(req.query.offset ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0, "Invalid offset.");
  const customers = db.prepare(`SELECT c.id, c.name, c.email, COUNT(o.id) AS orderCount,
      COALESCE(SUM(CASE WHEN o.payment_status = 'paid' THEN o.total_minor ELSE 0 END), 0) / 100.0 AS totalSpent
    FROM customers c LEFT JOIN customer_orders co ON co.customer_id = c.id
    LEFT JOIN orders o ON o.id = co.order_id
    GROUP BY c.id ORDER BY c.name, c.id LIMIT 100 OFFSET ?`).all(offset);
  res.json({ ok: true, customers });
});

router.get("/stats", (req, res) => {
  const daily = db.prepare(`WITH RECURSIVE days(day) AS (
      SELECT date('now', '+6 hours', '-29 days')
      UNION ALL SELECT date(day, '+1 day') FROM days WHERE day < date('now','+6 hours')
    ), volumes AS (
      SELECT date(created_at / 1000, 'unixepoch', '+6 hours') AS day, COUNT(*) AS orders
      FROM orders WHERE created_at >= unixepoch('now','+6 hours','start of day','-29 days','-6 hours') * 1000
      GROUP BY day
    ), paid AS (
      SELECT date(COALESCE(t.updated_at, w.reviewed_at, d.delivered_at, o.created_at) / 1000,
        'unixepoch', '+6 hours') AS day, SUM(o.total_minor) AS minor
      FROM orders o LEFT JOIN order_payments p ON p.order_id = o.id
      LEFT JOIN transactions t ON t.tran_id = p.tran_id
      LEFT JOIN wallet_payments w ON w.order_id = o.id
      LEFT JOIN delivery_receipts d ON d.order_id = o.id
      WHERE o.payment_status = 'paid' GROUP BY day
    )
    SELECT days.day AS date, COALESCE(volumes.orders, 0) AS orders, COALESCE(paid.minor, 0) / 100.0 AS revenue
    FROM days LEFT JOIN volumes USING(day) LEFT JOIN paid USING(day) ORDER BY days.day`).all();
  const lowStock = db.prepare(`SELECT p.id, p.name, i.stock FROM products p JOIN inventory i ON i.product_id = p.id
    WHERE p.enabled = 1 AND i.stock <= 5 ORDER BY i.stock, p.id`).all();
  const { count: pendingPaymentCount } = db.prepare(`SELECT COUNT(*) AS count FROM orders
    WHERE payment_status = 'unpaid' AND status NOT IN ('cancelled','delivered','returned')`).get();
  res.json({ ok: true, daily, lowStock, pendingPaymentCount });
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
  const changed = atomic(() => {
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(req.params.id);
    requireInput(order, "Order not found.", 404);
    if (order.status === status) return false;
    requireInput(progression[order.status]?.includes(status), "Invalid status transition.", 409);
    if (order.payment_method !== "cod" && order.payment_status !== "paid"){
      requireInput(status === "cancelled", "Payment must be resolved first.", 409);
    }
    requireInput(status !== "cancelled" || order.payment_status !== "paid", "Resolve the refund before cancellation.", 409);
    if (status === "cancelled"){
      db.prepare("DELETE FROM order_payments WHERE order_id = ?").run(order.id);
      db.prepare("UPDATE wallet_payments SET status = 'rejected', reviewed_at = ? WHERE order_id = ? AND status = 'pending'").run(Date.now(), order.id);
      restockOrder(order.id);
      releaseOrderBenefits(order.id);
    }
    if (status === "returned"){
      const request = db.prepare("SELECT status FROM return_requests WHERE order_id = ?").get(order.id);
      requireInput(!request || request.status === "approved", "Approve the return before receiving it.", 409);
      db.prepare("UPDATE return_requests SET status = 'received' WHERE order_id = ?").run(order.id);
    }
    if (status === "delivered"){
      db.prepare("INSERT INTO delivery_receipts VALUES (?,?)").run(order.id, Date.now());
      awardDelivery(order);
      if (order.payment_method === "cod"){
        db.prepare("UPDATE orders SET payment_status = 'paid' WHERE id = ? AND payment_status = 'unpaid'").run(order.id);
      }
    }
    db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(status, order.id);
    return true;
  });
  if (changed) notifyOrder("order.status_changed", req.params.id);
  return res.json({ ok: true, status });
});
router.get("/payment-reconciliation", (req, res) => {
  const payments = db.prepare(`SELECT r.*, t.amount, t.currency, t.bank_tran_id
    FROM payment_reconciliation r JOIN transactions t USING(tran_id) WHERE refunded_at IS NULL ORDER BY r.created_at LIMIT 100`).all();
  res.json({ ok: true, payments });
});

router.post("/payment-reconciliation/:tranId/refund", requireOrigin, (req, res) => {
  const reference = field(req.body?.reference, 120, "refund reference");
  const updated = db.prepare("UPDATE payment_reconciliation SET refunded_at = ?, refund_reference = ? WHERE tran_id = ? AND refunded_at IS NULL")
    .run(Date.now(), reference, req.params.tranId);
  requireInput(updated.changes === 1, "Reconciliation item unavailable.", 409);
  res.json({ ok: true });
});

router.post("/orders/:id/refund", requireOrigin, (req, res) => {
  const reference = field(req.body?.reference, 120, "refund reference");
  const changed = atomic(() => {
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(req.params.id);
    requireInput(order, "Order not found.", 404);
    const existing = db.prepare("SELECT reference FROM refunds WHERE order_id = ?").get(order.id);
    if (existing?.reference === reference) return false;
    requireInput(order.payment_status === "paid" && ["returned", "confirmed", "packed"].includes(order.status), "Order cannot be refunded.", 409);
    const inserted = db.prepare("INSERT OR IGNORE INTO refunds VALUES (?,?,?,?)").run(order.id, order.total_minor, reference, Date.now());
    requireInput(inserted.changes === 1, "Refund reference already used.", 409);
    const next = order.status === "returned" ? "returned" : "cancelled";
    if (next === "cancelled") restockOrder(order.id);
    releaseOrderBenefits(order.id);
    db.prepare("UPDATE orders SET status = ?, payment_status = 'refunded' WHERE id = ?").run(next, order.id);
    return true;
  });
  if (changed) notifyOrder("order.status_changed", req.params.id);
  res.json({ ok: true, paymentStatus: "refunded" });
});

router.get("/returns", (req, res) => {
  const returns = db.prepare("SELECT * FROM return_requests ORDER BY created_at DESC LIMIT 100").all();
  res.json({ ok: true, returns });
});

router.patch("/returns/:orderId", requireOrigin, (req, res) => {
  const status = req.body?.status;
  requireInput(["approved", "rejected"].includes(status), "Invalid return status.");
  const changed = db.prepare("UPDATE return_requests SET status = ? WHERE order_id = ? AND status = 'pending'").run(status, req.params.orderId);
  requireInput(changed.changes === 1, "Return request unavailable.", 409);
  res.json({ ok: true, status });
});

router.get("/coupons", (req, res) => {
  const coupons = db.prepare("SELECT * FROM coupons ORDER BY code").all().map(row => ({
    code: row.code, type: row.type, value: row.type === "fixed" ? row.value / 100 : row.value,
    minPurchase: row.min_purchase / 100, maxDiscount: row.max_discount === null ? null : row.max_discount / 100,
    expiry: row.expires_at, usageLimit: row.usage_limit, usedCount: row.used_count,
    customerId: row.customer_id, enabled: Boolean(row.enabled),
  }));
  res.json({ ok: true, coupons });
});

router.post("/coupons", requireOrigin, (req, res) => {
  const { code, type, value, minPurchase = 0, maxDiscount, expiry, usageLimit, customerId } = req.body || {};
  const key = field(code, 40, "coupon code").toUpperCase();
  requireInput(/^[A-Z0-9_-]+$/.test(key), "Invalid coupon code.");
  requireInput(["percentage", "fixed", "free-shipping"].includes(type), "Invalid coupon type.");
  let storedValue = 0;
  if (type === "percentage"){
    requireInput(typeof value === "number" && value > 0 && value <= 100, "Invalid percentage.");
    storedValue = value;
  } else if (type === "fixed"){
    storedValue = amount(value, "discount");
    requireInput(storedValue > 0, "Invalid discount.");
  }
  requireInput(expiry == null || (Number.isSafeInteger(expiry) && expiry > Date.now()), "Invalid expiry.");
  requireInput(usageLimit == null || (Number.isSafeInteger(usageLimit) && usageLimit > 0), "Invalid usage limit.");
  const owner = customerId == null ? null : field(customerId, 64, "customer ID");
  const inserted = db.prepare("INSERT OR IGNORE INTO coupons(code,type,value,min_purchase,max_discount,expires_at,usage_limit,customer_id) VALUES (?,?,?,?,?,?,?,?)")
    .run(key,type,storedValue,amount(minPurchase,"minimum purchase"),maxDiscount == null ? null : amount(maxDiscount,"maximum discount"),expiry ?? null,usageLimit ?? null,owner);
  requireInput(inserted.changes === 1, "Coupon already exists.", 409);
  res.status(201).json({ ok: true, code: key });
});

router.patch("/coupons/:code", requireOrigin, (req, res) => {
  requireInput(req.body?.enabled === false, "Set enabled to false to disable this coupon.");
  const updated = db.prepare("UPDATE coupons SET enabled = 0 WHERE code = ?").run(field(req.params.code, 40, "coupon code").toUpperCase());
  requireInput(updated.changes === 1, "Coupon not found.", 404);
  res.json({ ok: true });
});
router.get("/checkout/settings", (req, res) => res.json({ ok: true, settings: checkoutSettings() }));

router.patch("/checkout/settings", requireOrigin, (req, res) => {
  const patch = req.body;
  requireInput(patch && typeof patch === "object" && !Array.isArray(patch), "Invalid checkout settings.");
  const settings = atomic(() => {
    const current = checkoutSettings();
    if (Object.hasOwn(patch, "deliveryMethods")){
      requireInput(Array.isArray(patch.deliveryMethods) && patch.deliveryMethods.length > 0 &&
        patch.deliveryMethods.length <= 20, "Invalid delivery methods.");
      current.deliveryMethods = patch.deliveryMethods.map(method => {
        const id = field(method?.id, 32, "delivery method ID");
        requireInput(/^[a-z][a-z0-9-]*$/.test(id), "Invalid delivery method ID.");
        requireInput(typeof method.enabled === "boolean" && Number.isInteger(method.etaDays) &&
          method.etaDays >= 0 && method.etaDays <= 365, "Invalid delivery availability or ETA.");
        const priceDhaka = amount(method.priceDhaka, "Dhaka delivery price") / 100;
        const priceOutside = amount(method.priceOutside, "outside Dhaka delivery price") / 100;
        requireInput(id !== "pickup" || (priceDhaka === 0 && priceOutside === 0), "Pickup must be free.");
        return { id, label: field(method.label, 96, "delivery label"), eta: field(method.eta, 120, "delivery ETA"),
          etaDays: method.etaDays, priceDhaka, priceOutside, enabled: method.enabled };
      });
      requireInput(new Set(current.deliveryMethods.map(method => method.id)).size === current.deliveryMethods.length &&
        current.deliveryMethods.some(method => method.enabled), "Delivery IDs must be unique and at least one method must be enabled.");
    }
    if (Object.hasOwn(patch, "freeShippingThreshold")){
      current.freeShippingThreshold = patch.freeShippingThreshold === null ? null : amount(patch.freeShippingThreshold, "free shipping threshold") / 100;
    }
    if (Object.hasOwn(patch, "walletNumbers")){
      requireInput(patch.walletNumbers && typeof patch.walletNumbers === "object" &&
        !Array.isArray(patch.walletNumbers), "Invalid wallet numbers.");
      for (const provider of wallets){
        if (!Object.hasOwn(patch.walletNumbers, provider)) continue;
        const number = patch.walletNumbers[provider];
        requireInput(typeof number === "string" && (number === "" || /^(?:\+88)?01[3-9]\d{8}$/.test(number)), "Invalid merchant wallet number.");
        current.walletNumbers[provider] = number;
      }
    }
    if (Object.hasOwn(patch, "paymentMethods")){
      const pm = patch.paymentMethods;
      requireInput(pm && typeof pm === "object" && !Array.isArray(pm) && ["cod", "online", "wallet"].every(key => typeof pm[key] === "boolean" || !Object.hasOwn(pm, key)), "Invalid payment methods.");
      current.paymentMethods = { ...current.paymentMethods, ...Object.fromEntries(["cod", "online", "wallet"].filter(key => Object.hasOwn(pm, key)).map(key => [key, pm[key]])) };
      requireInput(Object.values(current.paymentMethods).some(Boolean), "Keep at least one payment method turned on.");
    }
    if (Object.hasOwn(patch, "returnsEnabled")){
      requireInput(typeof patch.returnsEnabled === "boolean", "Invalid returns setting.");
      current.returnsEnabled = patch.returnsEnabled;
    }
    saveCheckoutSettings(current);
    return current;
  });
  res.json({ ok: true, settings });
});

router.patch("/orders/:id/wallet-payment", requireOrigin, (req, res) => {
  const next = req.body?.status;
  requireInput(["verified", "rejected"].includes(next), "Invalid wallet review status.");
  const result = atomic(() => {
    const order = db.prepare("SELECT orders.*, w.status AS wallet_status FROM orders JOIN wallet_payments w ON w.order_id = orders.id WHERE orders.id = ?").get(req.params.id);
    requireInput(order, "Wallet payment not found.", 404);
    if (order.wallet_status === next) return { status: order.status, paymentStatus: order.payment_status };
    requireInput(order.wallet_status === "pending" && order.status === "pending" && order.payment_status === "unpaid",
      "Wallet payment already reviewed.", 409);
    if (next === "verified"){
      requireInput(amount(req.body?.amount, "amount received") === order.total_minor, "Received amount does not match the order.", 409);
    } else {
      restockOrder(order.id);
      releaseOrderBenefits(order.id);
    }
    const status = next === "verified" ? "confirmed" : "cancelled";
    const paymentStatus = next === "verified" ? "paid" : "unpaid";
    db.prepare("UPDATE wallet_payments SET status = ?, reviewed_at = ? WHERE order_id = ?").run(next, Date.now(), order.id);
    db.prepare("UPDATE orders SET status = ?, payment_status = ? WHERE id = ?").run(status, paymentStatus, order.id);
    return { status, paymentStatus, changed: true };
  });
  const { changed, ...payment } = result;
  if (changed) notifyOrder("order.status_changed", req.params.id);
  res.json({ ok: true, ...payment });
});

router.get("/products", (req, res) => res.json({ ok: true, products: readProducts(true) }));
router.post("/products", requireOrigin, (req, res) => {
  const id = atomic(() => insertProduct(req.body));
  res.status(201).json({ ok: true, productId: id });
});
router.patch("/products/:id", requireOrigin, (req, res) => {
  const id = Number(req.params.id);
  requireInput(Number.isSafeInteger(id) && id > 0, "Invalid product ID.");
  atomic(() => {
    const row = db.prepare("SELECT products.*, inventory.stock FROM products JOIN inventory ON product_id = id WHERE id = ?").get(id);
    requireInput(row, "Product not found.", 404);
    const current = { ...readMetadata(row), name: row.name, price: row.price / 100, salePrice: row.sale_price === null ? null : row.sale_price / 100,
      colors: JSON.parse(row.colors), sizes: JSON.parse(row.sizes), stock: row.stock, enabled: Boolean(row.enabled) };
    const product = productFields(req.body, current);
    db.prepare("UPDATE products SET name=?,price=?,sale_price=?,colors=?,sizes=?,enabled=?,metadata=? WHERE id=?")
      .run(product.name,product.price,product.sale,product.colors,product.sizes,product.enabled,product.metadata,id);
    if (Object.hasOwn(req.body || {}, "stock")) db.prepare("UPDATE inventory SET stock=? WHERE product_id=?").run(product.stock,id);
  });
  res.json({ ok: true, productId: id });
});
router.use(require("./reviews").adminReviews, require("./customer-data").adminRequests);
router.use(require("./fraud").adminFraud);   // block list
router.use(require("./backup").adminBackup);   // data backups
router.use(require("./finance").adminFinance);   // business model: budget, costs, sales, goal prices
router.use(require("./site-content").adminContent);   // editable page content

module.exports = router;
