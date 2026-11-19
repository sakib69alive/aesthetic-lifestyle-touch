const { db } = require("./db");
const { log } = require("./log");

const webhook = process.env.RESET_EMAIL_WEBHOOK_URL;
const secret = process.env.RESET_EMAIL_WEBHOOK_SECRET;
if (webhook && (!secret || new URL(webhook).protocol !== "https:")){
  throw new Error("Email requires an HTTPS webhook and a bearer secret.");
}

async function sendEmail(payload){
  const response = await fetch(webhook, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { authorization: "Bearer " + secret, "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("Email webhook rejected delivery.");
}

function notifyOrder(type, orderId){
  if (!webhook) return;
  try {
    const row = db.prepare("SELECT o.details, o.status, o.payment_status, o.total_minor, w.status AS wallet_status FROM orders o LEFT JOIN wallet_payments w ON w.order_id = o.id WHERE o.id = ?").get(orderId);
    if (!row) return;
    const to = JSON.parse(row.details).customer.email;
    void sendEmail({
      type, to, orderId, status: row.status, paymentStatus: row.wallet_status === "pending" ? "pending-verification" : row.payment_status,
      total: row.total_minor / 100, currency: "BDT",
    }).catch(() => log("warn", "order_email_failed", { type }));
  } catch {
    log("warn", "order_email_failed", { type });
  }
}

module.exports = { mailEnabled: Boolean(webhook), sendEmail, notifyOrder };
