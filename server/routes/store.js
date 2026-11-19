const express = require("express");
const { randomUUID } = require("node:crypto");
const { db } = require("../db");
const { createOrder, field, email, hash, readProducts } = require("../store");

const { currentCustomer } = require("./customer");
const router = express.Router();
router.get("/products", (req, res) => res.json({ ok: true, products: readProducts() }));
router.post("/orders", (req, res) => {
  const customer = req.get("origin") === req.app.locals.siteOrigin ? currentCustomer(req) : null;
  res.status(201).json(createOrder(req.body || {}, customer?.id));
});

router.get("/orders/:id/status", (req, res) => {
  const token = field(req.query.token, 43, "status token");
  const order = db.prepare("SELECT id, status, payment_status, total_minor FROM orders WHERE id = ? AND status_token_hash = ?")
    .get(req.params.id, hash(token));
  if (!order) return res.status(404).json({ ok: false, error: "Order not found." });
  res.set("Referrer-Policy", "no-referrer");
  return res.json({ ok: true, orderId: order.id, status: order.status, paymentStatus: order.payment_status, total: order.total_minor / 100 });
});

router.post("/contact", (req, res) => {
  const body = req.body || {};
  const id = randomUUID();
  db.prepare("INSERT INTO tickets VALUES (?,?,?,?,?,?)")
    .run(id, field(body.name, 120, "name"), email(body.email), field(body.subject, 160, "subject"), field(body.message, 4000, "message"), Date.now());
  res.status(201).json({ ok: true, ticketId: id });
});
module.exports = router;
