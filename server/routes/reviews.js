const express = require("express");
const { randomUUID, randomBytes, createHmac } = require("node:crypto");
const { db } = require("../db");
const { atomic, field, requireInput } = require("../store");
const { imageUrl } = require("../product-fields");
const { currentCustomer, requireOrigin } = require("./customer");

const reviews = express.Router();
const adminReviews = express.Router();
db.exec("CREATE TABLE IF NOT EXISTS review_vote_secret (id INTEGER PRIMARY KEY CHECK(id = 1), secret TEXT NOT NULL)");
db.prepare("INSERT OR IGNORE INTO review_vote_secret VALUES (1,?)").run(randomBytes(32).toString("hex"));
const voteSecret = db.prepare("SELECT secret FROM review_vote_secret WHERE id = 1").get().secret;

function formatReview(row){
  const names = row.name.trim().split(/\s+/);
  const author = names.length > 1 ? names[0] + " " + Array.from(names.at(-1))[0] + "." : names[0];
  return {
    id: row.id, author,
    rating: row.rating, text: row.text, photos: JSON.parse(row.photos),
    pinned: Boolean(row.pinned), reply: row.reply, at: row.created_at, helpful: row.helpful_count,
  };
}

const selectReviews = `SELECT r.*, c.name,
  (SELECT COUNT(*) FROM review_votes v WHERE v.review_id = r.id) AS helpful_count
  FROM product_reviews r JOIN customers c ON c.id = r.customer_id`;
function offsetFrom(req){
  const offset = Number(req.query.offset ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0, "Invalid offset.");
  return offset;
}

reviews.get("/products/:id/reviews", (req, res) => {
  const id = Number(req.params.id);
  requireInput(Number.isSafeInteger(id) && id > 0, "Invalid product ID.");
  requireInput(db.prepare("SELECT 1 FROM products WHERE id = ? AND enabled = 1").get(id), "Product unavailable.", 404);
  const rows = db.prepare(selectReviews + " WHERE r.product_id = ? AND r.status = 'approved' ORDER BY r.pinned DESC, r.created_at DESC, r.id LIMIT 50 OFFSET ?").all(id, offsetFrom(req));
  const summary = db.prepare("SELECT COALESCE(ROUND(AVG(rating),1),0) AS average, COUNT(*) AS count FROM product_reviews WHERE product_id = ? AND status = 'approved'").get(id);
  res.json({ reviews: rows.map(formatReview), summary });
});

reviews.post("/me/reviews", requireOrigin, (req, res) => {
  const customer = currentCustomer(req);
  requireInput(customer, "Sign in required.", 401);
  const { productId, rating, text, photos = [] } = req.body || {};
  requireInput(Number.isSafeInteger(productId) && productId > 0, "Invalid product ID.");
  requireInput(Number.isInteger(rating) && rating >= 1 && rating <= 5, "Rating must be between 1 and 5.");
  const message = field(text, 3000, "review");
  requireInput(Array.isArray(photos) && photos.length <= 3, "Use up to three HTTPS photos.");
  const urls = photos.map(url => imageUrl(url, requireInput));
  const id = randomUUID();
  atomic(() => {
    const purchase = db.prepare(`SELECT 1 FROM customer_orders co JOIN orders o ON o.id = co.order_id
      JOIN order_items i ON i.order_id = o.id WHERE co.customer_id = ? AND i.product_id = ?
      AND o.status = 'delivered' LIMIT 1`).get(customer.id, productId);
    requireInput(purchase, "Only delivered purchases may be reviewed.", 403);
    const inserted = db.prepare(`INSERT OR IGNORE INTO product_reviews
      (id,product_id,customer_id,rating,text,photos,created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(id, productId, customer.id, rating, message, JSON.stringify(urls), Date.now());
    requireInput(inserted.changes === 1, "Product already reviewed.", 409);
  });
  res.status(201).json({ ok: true, reviewId: id, status: "pending" });
});

reviews.post("/reviews/:id/helpful", requireOrigin, (req, res) => {
  const customer = currentCustomer(req);
  const voter = customer ? "customer:" + customer.id : "anon:" + createHmac("sha256", voteSecret)
    .update(new Date().toISOString().slice(0, 10) + "|" + (req.ip || "unknown")).digest("hex");
  const result = atomic(() => {
    requireInput(db.prepare(`SELECT 1 FROM product_reviews r JOIN products p ON p.id = r.product_id
      WHERE r.id = ? AND r.status = 'approved' AND p.enabled = 1`).get(req.params.id), "Review unavailable.", 404);
    const { changes } = db.prepare("INSERT OR IGNORE INTO review_votes VALUES (?,?)").run(req.params.id, voter);
    const { count } = db.prepare("SELECT COUNT(*) AS count FROM review_votes WHERE review_id = ?").get(req.params.id);
    return { helpfulCount: count, counted: changes === 1 };
  });
  res.json({ ok: true, ...result });
});

adminReviews.get("/reviews", (req, res) => {
  const status = req.query.status;
  requireInput(status === undefined || ["pending", "approved", "rejected"].includes(status), "Invalid review status.");
  const rows = db.prepare(selectReviews + " WHERE (? IS NULL OR r.status = ?) ORDER BY r.created_at DESC, r.id LIMIT 100 OFFSET ?")
    .all(status ?? null, status ?? null, offsetFrom(req));
  res.json({ ok: true, reviews: rows.map(row => ({ ...formatReview(row), productId: row.product_id, status: row.status })) });
});

adminReviews.patch("/reviews/:id", requireOrigin, (req, res) => {
  const { status, pinned, reply } = req.body || {};
  requireInput(["approved", "rejected"].includes(status), "Invalid review status.");
  requireInput(pinned === undefined || typeof pinned === "boolean", "Invalid pinned flag.");
  const replyText = reply === undefined ? null : field(reply, 2000, "reply", true);
  const changed = db.prepare(`UPDATE product_reviews SET status = ?,
    pinned = CASE WHEN ? = 'rejected' THEN 0 ELSE COALESCE(?,pinned) END,
    reply = CASE WHEN ? IS NULL THEN reply ELSE NULLIF(?, '') END WHERE id = ?`)
    .run(status, status, pinned === undefined ? null : Number(pinned), replyText, replyText, req.params.id);
  requireInput(changed.changes === 1, "Review not found.", 404);
  res.json({ ok: true, status });
});

module.exports = { reviews, adminReviews };
