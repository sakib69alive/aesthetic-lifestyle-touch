/* ================================================================
   SSLCOMMERZ PAYMENT ROUTES
   One integration covers bKash, Nagad, Rocket, and cards — SSLCommerz
   is the aggregator, the customer picks their method on SSLCommerz's
   own hosted payment page. This file only ever talks to SSLCommerz's
   server directly for anything that decides real money changed hands
   (session init + validation) — the browser redirect alone is never
   trusted, exactly per the spec's "verify payments through secure
   payment gateway webhooks" requirement.
   ================================================================ */
const express = require("express");
const { randomUUID } = require("node:crypto");
const { db, insertTransaction, getTransaction, markTransactionStatus } = require("../db");

const { atomic, expireOnlineOrders } = require("../store");
const { notifyOrder } = require("../mail");
const router = express.Router();

db.exec(`CREATE TABLE IF NOT EXISTS payment_reconciliation (
  tran_id TEXT PRIMARY KEY REFERENCES transactions(tran_id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  reason TEXT NOT NULL,
  refunded_at INTEGER,
  refund_reference TEXT,
  created_at INTEGER NOT NULL
)`);

const isLive = String(process.env.SSLCOMMERZ_IS_LIVE).toLowerCase() === "true";
const GATEWAY_HOST = isLive ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com";
const STORE_ID = process.env.SSLCOMMERZ_STORE_ID;
const STORE_PASSWD = process.env.SSLCOMMERZ_STORE_PASSWD;
const SERVER_BASE_URL = process.env.SERVER_BASE_URL || "http://localhost:4000";
const SITE_BASE_URL = process.env.SITE_BASE_URL || "http://localhost:5500";

function credentialsConfigured(){
  return !!(STORE_ID && STORE_PASSWD && STORE_ID !== "your_sandbox_store_id");
}

router.post("/init", async (req, res) => {
  if (!credentialsConfigured()){
    return res.status(503).json({ ok: false, error: "SSLCommerz credentials aren't set up yet — see server/.env.example." });
  }
  let boundTranId;
  try {
    const { orderId } = req.body || {};
    if (typeof orderId !== "string" || !/^[a-f0-9-]{36}$/.test(orderId)){
      return res.status(400).json({ ok: false, error: "Invalid order ID." });
    }
    expireOnlineOrders();
    const tranId = randomUUID().replaceAll("-", "");
    const order = atomic(() => {
      const row = db.prepare("SELECT * FROM orders WHERE id = ? AND payment_method = 'online' AND status = 'pending' AND payment_status = 'unpaid'").get(orderId);
      if (!row) return null;
      const active = db.prepare("SELECT status FROM order_payments JOIN transactions USING(tran_id) WHERE order_payments.order_id = ?").get(orderId);
      if (active && active.status !== "pending") return null;
      if (!Number.isSafeInteger(row.total_minor) || row.total_minor <= 0) throw new Error("Invalid stored total.");
      const customer = JSON.parse(row.details).customer;
      insertTransaction({ orderId, tranId, amount: row.total_minor / 100, customerName: customer.name, customerEmail: customer.email, customerPhone: customer.phone, purpose: "order" });
      db.prepare("INSERT INTO order_payments VALUES (?,?) ON CONFLICT(order_id) DO UPDATE SET tran_id = excluded.tran_id").run(orderId, tranId);
      return row;
    });
    if (!order) return res.status(409).json({ ok: false, error: "Order unavailable for payment." });
    boundTranId = tranId;
    const { name, email, phone } = JSON.parse(order.details).customer;

    const payload = new URLSearchParams({
      store_id: STORE_ID,
      store_passwd: STORE_PASSWD,
      total_amount: (order.total_minor / 100).toFixed(2),
      currency: "BDT",
      tran_id: tranId,
      success_url: `${SERVER_BASE_URL}/api/payment/success`,
      fail_url: `${SERVER_BASE_URL}/api/payment/fail`,
      cancel_url: `${SERVER_BASE_URL}/api/payment/cancel`,
      ipn_url: `${SERVER_BASE_URL}/api/payment/ipn`,
      shipping_method: "NO",
      product_name: "Store Order",
      product_category: "General",
      product_profile: "general",
      cus_name: name,
      cus_email: email,
      cus_add1: "N/A",
      cus_city: "Dhaka",
      cus_postcode: "1000",
      cus_country: "Bangladesh",
      cus_phone: phone,
    });

    const resp = await fetch(`${GATEWAY_HOST}/gwprocess/v4/api.php`, { method: "POST", body: payload, signal: AbortSignal.timeout(15000) });
    const data = await resp.json();
    if (!resp.ok || data.status !== "SUCCESS" || !data.GatewayPageURL) throw new Error("Gateway rejected initialization");
    const gateway = new URL(data.GatewayPageURL);
    if (gateway.origin !== GATEWAY_HOST) throw new Error("Invalid gateway URL");
    if (!db.prepare("SELECT 1 FROM order_payments WHERE tran_id = ?").get(tranId)) return res.sendStatus(409);
    res.json({ ok: true, gatewayUrl: gateway.href });
  } catch {
    if (boundTranId){
      try { db.prepare("DELETE FROM order_payments WHERE tran_id = ?").run(boundTranId); }
      catch { return res.sendStatus(500); }
    }
    return res.status(502).json({ ok: false, error: "Could not initialize payment." });
  }
});

/* ---------------- 2. VALIDATE ----------------
   Shared by the redirect handlers and the IPN handler below — the one
   place that actually asks SSLCommerz "did this val_id really clear?"
   instead of trusting whatever the browser or a POST body claims. */
async function validateWithSslcommerz(valId){
  const params = new URLSearchParams({ val_id: valId, store_id: STORE_ID, store_passwd: STORE_PASSWD, format: "json" });
  const resp = await fetch(`${GATEWAY_HOST}/validator/api/validationserverAPI.php?${params.toString()}`, { signal: AbortSignal.timeout(15000) });
  if (!resp.ok) throw new Error("Gateway validation unavailable");
  return resp.json();
}

async function handleGatewayCallback(req, res, outcome){
  const { tran_id: tranId, val_id: valId } = req.body || {};
  const ipn = outcome === "ipn";
  if (typeof tranId !== "string" || !tranId || tranId.length > 100 ||
      ((ipn || outcome === "success") && (typeof valId !== "string" || !valId || valId.length > 200))){
    return res.status(400).json({ ok: false, error: "Invalid callback." });
  }
  try {
    const transaction = getTransaction(tranId);
    if (!transaction) return res.sendStatus(404);
    if (!ipn && outcome !== "success" && transaction.status === "pending"){
      db.prepare("DELETE FROM order_payments WHERE tran_id = ?").run(tranId);
    }
    if (ipn && transaction.status !== "pending") return res.sendStatus(409);
    if (outcome === "success" && transaction.status !== "pending" &&
        (transaction.status !== "success" || transaction.val_id !== valId)) return res.sendStatus(409);
    if (transaction.status === "pending" && (ipn || outcome === "success")){
      const validation = await validateWithSslcommerz(valId);
      const amount = String(validation.amount ?? "");
      const expected = Number(transaction.amount);
      const amountMatches = /^\d+(?:\.\d{1,2})?$/.test(amount) && Number(amount) === expected;
      const verified = ["VALID", "VALIDATED"].includes(validation.status) &&
        validation.tran_id === tranId && validation.currency === "BDT" && transaction.currency === "BDT" && amountMatches;
      if (!verified) return res.sendStatus(422);
      const settled = atomic(() => {
        const order = db.prepare("SELECT id, status FROM orders WHERE id = ? AND payment_method = 'online'").get(transaction.order_id);
        const current = getTransaction(tranId);
        if (!order || current.status !== "pending") return false;
        const changed = db.prepare(`UPDATE orders SET payment_status = 'paid', status = 'confirmed'
          WHERE id = ? AND status = 'pending' AND payment_status = 'unpaid' AND total_minor = ?`)
          .run(order.id, Math.round(expected * 100)).changes;
        if (changed === 1){
          db.prepare("INSERT INTO order_payments VALUES (?,?) ON CONFLICT(order_id) DO UPDATE SET tran_id = excluded.tran_id").run(order.id, tranId);
        } else {
          const reason = order.status === "cancelled" ? "cancelled_order" : "additional_payment";
          db.prepare("INSERT INTO payment_reconciliation (tran_id,order_id,reason,created_at) VALUES (?,?,?,?)").run(tranId, order.id, reason, Date.now());
        }
        markTransactionStatus(tranId, "success", {
          valId, cardType: validation.card_type, bankTranId: validation.bank_tran_id,
        });
        return changed === 1 ? "order-paid" : "reconciliation";
      });
      if (!settled) return res.sendStatus(409);
      if (settled === "order-paid") notifyOrder("order.status_changed", transaction.order_id);
    }
    if (ipn) return res.sendStatus(200);
    const query = new URLSearchParams({ payment_return: "1", orderId: transaction.order_id });
    return res.redirect(302, SITE_BASE_URL + "/checkout.html?" + query);
  } catch {
    return res.status(502).json({ ok: false, error: "Could not verify the payment." });
  }
}

router.post("/success", (req, res) => handleGatewayCallback(req, res, "success"));
router.post("/fail", (req, res) => handleGatewayCallback(req, res, "failed"));
router.post("/cancel", (req, res) => handleGatewayCallback(req, res, "cancelled"));
router.post("/ipn", (req, res) => handleGatewayCallback(req, res, "ipn"));

module.exports = router;
