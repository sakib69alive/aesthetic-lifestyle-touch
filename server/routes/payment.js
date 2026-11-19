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
const { insertTransaction, getTransaction, markTransactionStatus } = require("../db");

const router = express.Router();

const isLive = String(process.env.SSLCOMMERZ_IS_LIVE).toLowerCase() === "true";
const GATEWAY_HOST = isLive ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com";
const STORE_ID = process.env.SSLCOMMERZ_STORE_ID;
const STORE_PASSWD = process.env.SSLCOMMERZ_STORE_PASSWD;
const SERVER_BASE_URL = process.env.SERVER_BASE_URL || "http://localhost:4000";
const SITE_BASE_URL = process.env.SITE_BASE_URL || "http://localhost:5500";

function credentialsConfigured(){
  return !!(STORE_ID && STORE_PASSWD && STORE_ID !== "your_sandbox_store_id");
}

/* ---------------- 1. INITIATE ----------------
   Frontend calls this with the order it already built (in localStorage)
   — the server never needs to know about products, cart lines, or
   accounts, it just needs an amount and something to call back with. */
router.post("/init", async (req, res) => {
  if (!credentialsConfigured()){
    return res.status(503).json({ ok: false, error: "SSLCommerz credentials aren't set up yet — see server/.env.example." });
  }
  try {
    const { orderId, amount, customerName, customerEmail, customerPhone, purpose } = req.body || {};
    if (typeof orderId !== "string" || !orderId || orderId.length > 100 || !["number", "string"].includes(typeof amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0){
      return res.status(400).json({ ok: false, error: "orderId and a positive amount are required." });
    }

    const tranId = randomUUID().replaceAll("-", "");
    insertTransaction({ orderId, tranId, amount: Number(amount), customerName, customerEmail, customerPhone, purpose });

    const payload = new URLSearchParams({
      store_id: STORE_ID,
      store_passwd: STORE_PASSWD,
      total_amount: String(Number(amount)),
      currency: "BDT",
      tran_id: tranId,
      success_url: `${SERVER_BASE_URL}/api/payment/success`,
      fail_url: `${SERVER_BASE_URL}/api/payment/fail`,
      cancel_url: `${SERVER_BASE_URL}/api/payment/cancel`,
      ipn_url: `${SERVER_BASE_URL}/api/payment/ipn`,
      shipping_method: "NO",
      product_name: purpose === "custom-request" ? "Custom Product Request" : "Store Order",
      product_category: "General",
      product_profile: "general",
      cus_name: customerName || "Customer",
      cus_email: customerEmail || "customer@example.com",
      cus_add1: "N/A",
      cus_city: "Dhaka",
      cus_postcode: "1000",
      cus_country: "Bangladesh",
      cus_phone: customerPhone || "01700000000",
    });

    const resp = await fetch(`${GATEWAY_HOST}/gwprocess/v4/api.php`, { method: "POST", body: payload });
    const data = await resp.json();
    if (data.status !== "SUCCESS" || !data.GatewayPageURL){
      return res.status(502).json({ ok: false, error: "SSLCommerz rejected the session." });
    }
    res.json({ ok: true, gatewayUrl: data.GatewayPageURL, tranId });
  } catch (err) {
    res.status(502).json({ ok: false, error: "Could not initialize payment." });
  }
});

/* ---------------- 2. VALIDATE ----------------
   Shared by the redirect handlers and the IPN handler below — the one
   place that actually asks SSLCommerz "did this val_id really clear?"
   instead of trusting whatever the browser or a POST body claims. */
async function validateWithSslcommerz(valId){
  const params = new URLSearchParams({ val_id: valId, store_id: STORE_ID, store_passwd: STORE_PASSWD, format: "json" });
  const resp = await fetch(`${GATEWAY_HOST}/validator/api/validationserverAPI.php?${params.toString()}`);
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
    if (transaction.status === "pending" && (ipn || outcome === "success")){
      const validation = await validateWithSslcommerz(valId);
      const amount = String(validation.amount ?? "");
      const expected = Number(transaction.amount);
      const amountMatches = /^\d+(?:\.\d{1,2})?$/.test(amount) && Number(amount) === expected;
      const verified = ["VALID", "VALIDATED"].includes(validation.status) &&
        validation.tran_id === tranId && validation.currency === transaction.currency && amountMatches;
      if (!verified) return res.sendStatus(422);
      markTransactionStatus(tranId, "success", {
        valId, cardType: validation.card_type, bankTranId: validation.bank_tran_id,
      });
    }
    if (ipn) return res.sendStatus(200);
    const query = new URLSearchParams({ payment_return: "1", orderId: transaction.order_id, tran_id: tranId });
    return res.redirect(302, SITE_BASE_URL + "/checkout.html?" + query);
  } catch {
    return res.status(502).json({ ok: false, error: "Could not verify the payment." });
  }
}

router.post("/success", (req, res) => handleGatewayCallback(req, res, "success"));
router.post("/fail", (req, res) => handleGatewayCallback(req, res, "failed"));
router.post("/cancel", (req, res) => handleGatewayCallback(req, res, "cancelled"));
router.post("/ipn", (req, res) => handleGatewayCallback(req, res, "ipn"));

/* ---------------- 4. STATUS ----------------
   The frontend's only real source of truth after returning from the
   gateway — never read "success" off the URL query string alone. */
router.get("/status/:tranId", (req, res) => {
  const t = getTransaction(req.params.tranId);
  if (!t) return res.status(404).json({ ok: false, error: "Unknown transaction." });
  res.json({ ok: true, status: t.status, orderId: t.order_id, amount: t.amount, tranId: t.tran_id });
});

module.exports = router;
