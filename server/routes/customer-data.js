const express = require("express");
const { randomUUID } = require("node:crypto");
const { db } = require("../db");
const { atomic, field, email, requireInput } = require("../store");
const { currentCustomer, requireOrigin } = require("./customer");

const customerData = express.Router();
const adminRequests = express.Router();

atomic(() => {
  if (!db.prepare("PRAGMA table_info(tickets)").all().some(column => column.name === "customer_id")){
    db.exec("ALTER TABLE tickets ADD COLUMN customer_id TEXT REFERENCES customers(id)");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS tickets_customer ON tickets(customer_id,created_at);
    CREATE TABLE IF NOT EXISTS customer_addresses (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(id),
      details TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS addresses_customer ON customer_addresses(customer_id);
    CREATE UNIQUE INDEX IF NOT EXISTS address_default ON customer_addresses(customer_id) WHERE is_default = 1;
    CREATE TABLE IF NOT EXISTS custom_product_requests (
      id TEXT PRIMARY KEY,
      customer_id TEXT REFERENCES customers(id),
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      description TEXT NOT NULL,
      budget TEXT NOT NULL,
      urgency TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'submitted',
      quotation_minor INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS custom_requests_customer ON custom_product_requests(customer_id,created_at);
  `);
});

atomic(() => {
  const columns = db.prepare("PRAGMA table_info(custom_product_requests)").all().map(row => row.name);
  for (const column of ["phone", "product_name", "reference_url", "quotation_notes", "links", "photos"]){
    if (!columns.includes(column)) db.exec("ALTER TABLE custom_product_requests ADD COLUMN " + column + " TEXT");
  }
  db.exec("UPDATE custom_product_requests SET status = 'quoted' WHERE status = 'quotation-sent' AND quotation_minor IS NOT NULL");
  db.exec("UPDATE customer_addresses SET is_default = 1 WHERE id IN (SELECT MIN(id) FROM customer_addresses GROUP BY customer_id HAVING MAX(is_default) = 0)");
});

function signedIn(req){
  const customer = currentCustomer(req);
  requireInput(customer, "Sign in required.", 401);
  return customer;
}

function offsetFrom(req){
  const offset = Number(req.query.offset ?? 0);
  requireInput(Number.isSafeInteger(offset) && offset >= 0, "Invalid offset.");
  return offset;
}

function addressDetails(values){
  const result = {};
  for (const key of ["label", "name", "phone", "division", "district", "upazila", "area", "street", "apartment", "postal"]){
    result[key] = field(values[key], 160, key, !["name", "division", "district", "street"].includes(key));
  }
  if (result.phone) requireInput(/^\+?[\d ()-]{7,24}$/.test(result.phone) && result.phone.replace(/\D/g, "").length >= 7, "Invalid phone.");
  return result;
}

function formatAddress(row){
  return { ...JSON.parse(row.details), id: row.id, isDefault: Boolean(row.is_default) };
}

customerData.get("/me/addresses", (req, res) => {
  const { id } = signedIn(req);
  const addresses = db.prepare("SELECT * FROM customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, created_at, id")
    .all(id).map(formatAddress);
  res.json({ ok: true, addresses });
});

customerData.post("/me/addresses", requireOrigin, (req, res) => {
  const { id: customerId } = signedIn(req);
  const body = req.body || {};
  const details = addressDetails(body);
  requireInput(body.isDefault === undefined || typeof body.isDefault === "boolean", "Invalid default flag.");
  const id = randomUUID();
  const address = atomic(() => {
    const { count } = db.prepare("SELECT COUNT(*) AS count FROM customer_addresses WHERE customer_id = ?").get(customerId);
    requireInput(count < 10, "Address limit reached.", 409);
    const isDefault = Boolean(body.isDefault) || count === 0;
    if (isDefault) db.prepare("UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ? AND is_default = 1").run(customerId);
    db.prepare("INSERT INTO customer_addresses VALUES (?,?,?,?,?)").run(id, customerId, JSON.stringify(details), Number(isDefault), Date.now());
    return { ...details, id, isDefault };
  });
  res.status(201).json({ ok: true, address });
});

customerData.patch("/me/addresses/:id", requireOrigin, (req, res) => {
  const { id: customerId } = signedIn(req);
  const body = req.body || {};
  const address = atomic(() => {
    const row = db.prepare("SELECT * FROM customer_addresses WHERE id = ? AND customer_id = ?").get(req.params.id, customerId);
    requireInput(row, "Address not found.", 404);
    requireInput(body.isDefault === undefined || typeof body.isDefault === "boolean", "Invalid default flag.");
    const details = addressDetails({ ...JSON.parse(row.details), ...body });
    requireInput(!(row.is_default && body.isDefault === false), "Select another default address first.", 409);
    const isDefault = body.isDefault ?? Boolean(row.is_default);
    if (isDefault) db.prepare("UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ? AND is_default = 1").run(customerId);
    db.prepare("UPDATE customer_addresses SET details = ?, is_default = ? WHERE id = ?").run(JSON.stringify(details), Number(isDefault), row.id);
    return { ...details, id: row.id, isDefault };
  });
  res.json({ ok: true, address });
});

customerData.delete("/me/addresses/:id", requireOrigin, (req, res) => {
  const { id } = signedIn(req);
  atomic(() => {
    const deleted = db.prepare("DELETE FROM customer_addresses WHERE id = ? AND customer_id = ? RETURNING is_default").get(req.params.id, id);
    requireInput(deleted, "Address not found.", 404);
    if (deleted.is_default) db.prepare(`UPDATE customer_addresses SET is_default = 1 WHERE id =
      (SELECT id FROM customer_addresses WHERE customer_id = ? ORDER BY created_at, id LIMIT 1)`).run(id);
  });
  res.json({ ok: true });
});

customerData.get("/me/tickets", (req, res) => {
  const { id } = signedIn(req);
  const tickets = db.prepare(`SELECT id,subject,message,status,created_at AS createdAt FROM tickets
    WHERE customer_id = ? ORDER BY created_at DESC,id LIMIT 50 OFFSET ?`).all(id, offsetFrom(req));
  res.json({ ok: true, tickets });
});

/* ---------- safe reference links + photos ----------
   Customers may only share links from these well-known social sites (no shops, shorteners or unknown
   domains), and photos are checked by their real bytes and kept private: only the admin can view them. */
const LINK_HOSTS = { tiktok: ["tiktok.com"], instagram: ["instagram.com"], x: ["x.com", "twitter.com"], youtube: ["youtube.com", "youtu.be"], facebook: ["facebook.com", "fb.watch"] };
function safeLink(value){
  requireInput(typeof value === "string" && value.length <= 300, "Invalid link.");
  let url; try { url = new URL(value.trim()); } catch {}
  requireInput(url && url.protocol === "https:" && !url.username && !url.password && !url.port, "Links must start with https://");
  const host = url.hostname.toLowerCase();
  const platform = Object.keys(LINK_HOSTS).find(key => LINK_HOSTS[key].some(domain => host === domain || host.endsWith("." + domain)));
  requireInput(platform, "For your safety we only accept TikTok, Instagram, X, YouTube or Facebook links.");
  return { platform, url: url.href };
}
const MAX_REQUEST_PHOTOS = 6, MAX_REQUEST_PHOTO_BYTES = 1.5 * 1024 * 1024, MAX_REQUEST_MEDIA_COUNT = 600;
db.exec("CREATE TABLE IF NOT EXISTS request_media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, created_at INTEGER NOT NULL)");
function sniffImage(buf){
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
customerData.post("/custom-requests/photos", requireOrigin, express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: MAX_REQUEST_PHOTO_BYTES }), (req, res) => {
  const buf = req.body;
  requireInput(Buffer.isBuffer(buf) && buf.length > 0 && buf.length <= MAX_REQUEST_PHOTO_BYTES, "Photo is empty or too large.");
  const mime = sniffImage(buf);
  requireInput(mime, "Only JPEG, PNG or WebP photos are accepted.");
  const id = randomUUID().replaceAll("-", "");
  requireInput(db.prepare("SELECT COUNT(*) AS n FROM request_media").get().n < MAX_REQUEST_MEDIA_COUNT, "Photo uploads are full right now. Please try again later.", 503);
  db.prepare("INSERT INTO request_media (id, mime, data, created_at) VALUES (?,?,?,?)").run(id, mime, buf, Date.now());
  res.status(201).json({ ok: true, id });
});

const urgencies = ["low", "normal", "high", "urgent"];
const requestStatuses = ["under-review", "quoted", "accepted", "declined", "completed"];

function formatRequest(row){
  return { id: row.id, name: row.name, email: row.email, description: row.description, budget: row.budget,
    phone: row.phone, productName: row.product_name, referenceUrl: row.reference_url, links: JSON.parse(row.links || "[]"), photos: JSON.parse(row.photos || "[]"), urgency: row.urgency, status: row.status, quotation: row.quotation_minor === null ? null : { amount: row.quotation_minor / 100, notes: row.quotation_notes || "" },
    createdAt: row.created_at };
}

customerData.post("/custom-requests", (req, res) => {
  const customer = req.get("origin") === req.app.locals.siteOrigin ? currentCustomer(req) : null;
  const body = req.body || {};
  const id = randomUUID();
  const urgency = field(body.urgency ?? "normal", 12, "urgency").toLowerCase();
  requireInput(urgencies.includes(urgency), "Invalid urgency.");
  const phone = field(body.phone, 24, "phone");
  requireInput(/^\+?[\d ()-]{7,24}$/.test(phone) && phone.replace(/\D/g, "").length >= 7, "Invalid phone.");
  const productName = field(body.productName, 160, "product name");
  const rawLinks = body.links ?? (body.referenceUrl ? [body.referenceUrl] : []);
  requireInput(Array.isArray(rawLinks) && rawLinks.length <= 6, "Too many links.");
  const links = [...new Map(rawLinks.map(safeLink).map(link => [link.url, link])).values()];
  const rawPhotos = body.photos ?? [];
  requireInput(Array.isArray(rawPhotos) && rawPhotos.length <= MAX_REQUEST_PHOTOS && rawPhotos.every(id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id)), "Invalid photos.");
  const photos = [...new Set(rawPhotos)];
  requireInput(photos.every(id => db.prepare("SELECT 1 FROM request_media WHERE id = ?").get(id)), "Photo not found — please upload it again.");
  const referenceUrl = links[0]?.url ?? null;
  const budget = typeof body.budget === "number" ? String(body.budget) : body.budget;
  requireInput(typeof body.budget !== "number" || (Number.isFinite(body.budget) && body.budget >= 0), "Invalid budget.");
  db.prepare(`INSERT INTO custom_product_requests(id,customer_id,name,email,description,budget,urgency,created_at,phone,product_name,reference_url,links,photos)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, customer?.id ?? null, field(body.name ?? customer?.name, 120, "name"),
    email(body.email ?? customer?.email), field(body.description, 4000, "description"), field(budget, 100, "budget", true), urgency, Date.now(), phone, productName, referenceUrl, JSON.stringify(links), JSON.stringify(photos));
  res.status(201).json({ ok: true, requestId: id, status: "submitted" });
});

customerData.get("/me/custom-requests", (req, res) => {
  const { id } = signedIn(req);
  const requests = db.prepare("SELECT * FROM custom_product_requests WHERE customer_id = ? ORDER BY created_at DESC,id LIMIT 50 OFFSET ?")
    .all(id, offsetFrom(req)).map(formatRequest);
  res.json({ ok: true, requests });
});

adminRequests.get("/custom-requests", (req, res) => {
  const requests = db.prepare("SELECT * FROM custom_product_requests ORDER BY created_at DESC,id LIMIT 100 OFFSET ?")
    .all(offsetFrom(req)).map(row => ({ ...formatRequest(row), customerId: row.customer_id }));
  res.json({ ok: true, requests });
});

adminRequests.get("/custom-requests/media/:id", (req, res) => {
  if (!/^[a-f0-9]{32}$/.test(req.params.id)) return res.sendStatus(404);
  const row = db.prepare("SELECT mime, data FROM request_media WHERE id = ?").get(req.params.id);
  if (!row) return res.sendStatus(404);
  res.set({ "Content-Type": row.mime, "Cache-Control": "private, max-age=3600", "Cross-Origin-Resource-Policy": "cross-origin", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'" });
  return res.end(Buffer.from(row.data));
});

adminRequests.patch("/custom-requests/:id", requireOrigin, (req, res) => {
  const { status, quotation } = req.body || {};
  requireInput(requestStatuses.includes(status), "Invalid request status.");
  const amount = quotation?.amount;
  requireInput(quotation === undefined || (Number.isFinite(amount) && amount >= 0 && amount <= 100000000 &&
    Number(amount.toFixed(2)) === amount), "Invalid quotation.");
  const notes = quotation === undefined ? null : field(quotation.notes, 2000, "notes", true);
  const existing = db.prepare("SELECT quotation_minor FROM custom_product_requests WHERE id = ?").get(req.params.id);
  requireInput(existing, "Request not found.", 404);
  requireInput(status !== "quoted" || quotation !== undefined || existing.quotation_minor !== null, "Quotation required.");
  const changed = db.prepare("UPDATE custom_product_requests SET status = ?, quotation_minor = COALESCE(?,quotation_minor), quotation_notes = COALESCE(?,quotation_notes) WHERE id = ?")
    .run(status, quotation === undefined ? null : Math.round(amount * 100), notes, req.params.id);
  requireInput(changed.changes === 1, "Request not found.", 404);
  res.json({ ok: true, status });
});

customerData.post("/me/custom-requests/:id/respond", requireOrigin, (req, res) => {
  const customer = signedIn(req);
  requireInput(typeof req.body?.accept === "boolean", "Invalid response.");
  const status = req.body.accept ? "accepted" : "declined";
  const changed = db.prepare("UPDATE custom_product_requests SET status = ? WHERE id = ? AND customer_id = ? AND status = 'quoted' AND quotation_minor IS NOT NULL")
    .run(status, req.params.id, customer.id);
  requireInput(changed.changes === 1, "No open quotation.", 409);
  res.json({ ok: true, status });
});

module.exports = { customerData, adminRequests };
