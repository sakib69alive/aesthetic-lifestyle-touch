const express = require("express");
const { randomUUID } = require("node:crypto");
const { db } = require("../db");
const { createOrder, previewCoupon, field, email, hash, readProducts } = require("../store");

const { currentCustomer } = require("./customer");
require("./customer-data");
const { checkoutSettings } = require("../checkout-settings");
const { notifyOrder } = require("../mail");
const router = express.Router();
router.get("/checkout/settings", (req, res) => {
  const settings = checkoutSettings();
  res.json({ ok: true, settings: { ...settings, deliveryMethods: settings.deliveryMethods.filter(method => method.enabled) } });
});
router.get("/products", (req, res) => res.json({ ok: true, products: readProducts() }));
router.post("/coupons/preview", (req, res) => {
  const customer = req.get("origin") === req.app.locals.siteOrigin ? currentCustomer(req) : null;
  res.json(previewCoupon(req.body, customer?.id));
});
router.post("/orders", (req, res) => {
  const customer = req.get("origin") === req.app.locals.siteOrigin ? currentCustomer(req) : null;
  const order = createOrder(req.body || {}, customer?.id, { ip: req.ip });
  notifyOrder("order.created", order.orderId);
  res.status(201).json(order);
});

router.get("/orders/:id/status", (req, res) => {
  const token = field(req.query.token, 43, "status token");
  const order = db.prepare("SELECT orders.id, orders.status, CASE WHEN w.status = 'pending' THEN 'pending-verification' ELSE payment_status END AS payment_status, total_minor FROM orders LEFT JOIN wallet_payments w ON w.order_id = orders.id WHERE orders.id = ? AND status_token_hash = ?")
    .get(req.params.id, hash(token));
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });
  res.set("Referrer-Policy", "no-referrer");
  return res.json({ ok: true, orderId: order.id, status: order.status, paymentStatus: order.payment_status, total: order.total_minor / 100 });
});

router.post("/contact", (req, res) => {
  const body = req.body || {};
  const id = randomUUID();
  const customer = req.get("origin") === req.app.locals.siteOrigin ? currentCustomer(req) : null;
  db.prepare("INSERT INTO tickets (id,name,email,subject,message,created_at,customer_id) VALUES (?,?,?,?,?,?,?)")
    .run(id, field(body.name, 120, "name"), email(body.email), field(body.subject, 160, "subject"), field(body.message, 4000, "message"), Date.now(), customer?.id ?? null);
  res.status(201).json({ ok: true, ticketId: id });
});
module.exports = router;
