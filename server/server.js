require("dotenv").config();
const express = require("express");
const cors = require("cors");
const paymentRoutes = require("./routes/payment");
const storeRoutes = require("./routes/store");
const adminRoutes = require("./routes/admin");
const { customerRoutes, meRoutes } = require("./routes/customer");

const { db } = require("./db");
const { log } = require("./log");
const { reviews } = require("./routes/reviews");
const { customerData } = require("./routes/customer-data");
const app = express();
app.disable("x-powered-by");
app.set("query parser", "simple");
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.locals.siteOrigin = new URL(process.env.SITE_BASE_URL || "http://localhost:5500").origin;
app.use(cors({ origin: (origin, done) => done(null, origin === app.locals.siteOrigin || (process.env.NODE_ENV !== "production" && /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)[\d.]+:5500$/.test(origin || ""))), credentials: true, methods: ["GET", "POST", "PATCH", "DELETE"] }));
app.use((req, res, next) => {
  res.set({
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  if (req.secure) res.set("Strict-Transport-Security", "max-age=31536000");
  next();
});

function limit(max, windowMs){
  const clients = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of clients) if (entry.until <= now) clients.delete(ip);
  }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now();
    let entry = clients.get(req.ip);
    if (!entry || entry.until <= now) {
      if (!entry && clients.size >= 10000) return res.sendStatus(503);
      entry = { count: 0, until: now + windowMs };
      clients.set(req.ip, entry);
    }
    if (++entry.count <= max) return next();
    res.set("Retry-After", String(Math.ceil((entry.until - now) / 1000)));
    return res.status(429).json({ ok: false, error: "Too many requests." });
  };
}

app.use("/api", limit(180, 60000));
const createLimit = limit(15, 60000);
app.post("/api/orders", createLimit);
app.post("/api/me/reviews", limit(6, 60000));
app.post("/api/reviews/:id/helpful", limit(30, 60000));
app.post("/api/coupons/preview", limit(30, 60000));
app.use("/api/contact", limit(5, 60000));
app.post("/api/custom-requests", limit(5, 60000));
app.post("/api/custom-requests/photos", limit(14, 60000));
app.use("/api/admin/login", limit(12, 15 * 60000));
app.use("/api/admin/account", limit(8, 15 * 60000));   // changing the email or password checks the current password: slow down guessing
app.use("/api/payment/init", limit(15, 60000));
app.post(["/api/payment/success", "/api/payment/fail", "/api/payment/cancel", "/api/payment/ipn"], limit(90, 60000));
const customerAuthLimit = limit(12, 15 * 60000);
app.post(["/api/customer/signup", "/api/customer/login", "/api/customer/password-reset", "/api/customer/password-reset/confirm"], customerAuthLimit);
const smallJson = express.json({ limit: "50kb" });
const financeJson = express.json({ limit: "1mb" });
app.use((req, res, next) => (req.path === "/api/admin/finance" ? financeJson(req, res, next) : smallJson(req, res, next)));   // the finance document is bigger than other requests
app.use(express.urlencoded({ extended: false, limit: "16kb", parameterLimit: 40 }));

app.use("/api/payment", paymentRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/customer", customerRoutes);
app.use("/api", meRoutes, storeRoutes, reviews, customerData, require("./routes/site-content").publicContent);
app.get("/api/health", (req, res) => {
  try {
    db.prepare("SELECT id FROM orders LIMIT 1").get();
    return res.json({ ok: true, database: "up" });
  } catch {
    log("error", "health_database_unavailable");
    return res.status(503).json({ ok: false, database: "down" });
  }
});
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) log("error", "request_failed");
  const message = status === 500 ? "Internal server error." : error.expose === true ? "Invalid request." : error.message;
  return res.status(status).json({ ok: false, error: message });
});

if (require.main === module) {
  const { expireOnlineOrders } = require("./store");
  const sweep = () => {
    try { expireOnlineOrders(); }
    catch { log("error", "order_expiry_failed"); }
  };
  sweep();
  setInterval(sweep, 15000).unref();
  require("./routes/backup").startAutoBackup();   // weekly automatic data backup
  const port = process.env.PORT || 4000;
  app.listen(port, () => log("info", "api_started"));
}
module.exports = app;
