/* Editable page content: the owner can override the text, photos and layout of the storefront
   from the admin panel.
   Public: GET /api/site-content  ->  { ok, content: { key: value } }
   Admin : PATCH /api/admin/site-content { changes: { key: "new value" | null } }   (null / "" = back to the page's own default)
   Keys:
     page.key            plain text (<= 4000 chars), rendered as text, never as HTML
     page.img-N          one photo: an https URL or an uploaded photo (/api/media/<id>)
     data.name           structured layout (collections, hero products, store filters …) as a JSON string (<= 30000 chars)
   Photos: POST /api/admin/media (raw jpeg/png/webp body) -> { ok, url: "/api/media/<id>" }; GET /api/media/:id is public + cacheable. */
const express = require("express");
const { createHash } = require("node:crypto");
const { db } = require("../db");
const { atomic, requireInput } = require("../store");
const { imageUrl } = require("../product-fields");
const { requireOrigin } = require("./customer");

db.exec(`CREATE TABLE IF NOT EXISTS site_content (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`);
db.exec(`CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at INTEGER NOT NULL
)`);

const KEY = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const MAX_MEDIA_BYTES = 3 * 1024 * 1024;
const MAX_MEDIA_COUNT = 400;
const publicContent = express.Router();
const adminContent = express.Router();

/* ---------- photo storage ---------- */
function sniffImage(buf){
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
/* Same bytes -> same id, so uploading one photo twice never stores it twice. */
function storeMedia(buf){
  requireInput(Buffer.isBuffer(buf) && buf.length > 0 && buf.length <= MAX_MEDIA_BYTES, "Photo is empty or larger than 3 MB.");
  const mime = sniffImage(buf);
  requireInput(mime, "Only JPEG, PNG or WebP photos can be uploaded.");
  const id = createHash("sha256").update(buf).digest("hex").slice(0, 32);
  if (!db.prepare("SELECT 1 FROM media WHERE id = ?").get(id)){
    requireInput(db.prepare("SELECT COUNT(*) AS n FROM media").get().n < MAX_MEDIA_COUNT, "Photo library is full — remove unused photos first.");
    db.prepare("INSERT INTO media (id, mime, data, created_at) VALUES (?,?,?,?)").run(id, mime, buf, Date.now());
  }
  return "/api/media/" + id;
}

publicContent.get("/media/:id", (req, res) => {
  if (!/^[a-f0-9]{32}$/.test(req.params.id)) return res.sendStatus(404);
  const row = db.prepare("SELECT mime, data FROM media WHERE id = ?").get(req.params.id);
  if (!row) return res.sendStatus(404);
  res.set({
    "Content-Type": row.mime,
    "Cache-Control": "public, max-age=31536000, immutable",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    "X-Content-Type-Options": "nosniff",
  });
  return res.end(Buffer.from(row.data));
});

adminContent.post("/media", requireOrigin, express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: MAX_MEDIA_BYTES }), (req, res) => {
  const url = storeMedia(req.body);
  res.json({ ok: true, url });
});

/* ---------- text / layout ---------- */
function layoutValue(raw){
  requireInput(typeof raw === "string" && raw.length <= 30000, "Layout is too large.");
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
  requireInput(parsed !== null && typeof parsed === "object", "Layout must be valid JSON.");
  return JSON.stringify(parsed);
}
function photoValue(raw){
  return typeof raw === "string" && /^\/api\/media\/[a-f0-9]{32}$/.test(raw) ? raw : imageUrl(raw, requireInput);
}

publicContent.get("/site-content", (req, res) => {
  const content = Object.fromEntries(db.prepare("SELECT key, value FROM site_content").all().map(r => [r.key, r.value]));
  res.json({ ok: true, content });
});

adminContent.patch("/site-content", requireOrigin, (req, res) => {
  const changes = req.body && req.body.changes;
  requireInput(changes && typeof changes === "object" && !Array.isArray(changes), "Invalid content changes.");
  const entries = Object.entries(changes);
  requireInput(entries.length > 0 && entries.length <= 200, "Send between 1 and 200 changes.");
  atomic(() => {
    for (const [key, raw] of entries){
      requireInput(key.length <= 100 && KEY.test(key), "Invalid content key.");
      if (raw === null || raw === ""){ db.prepare("DELETE FROM site_content WHERE key = ?").run(key); continue; }
      let value;
      if (key.startsWith("data.")) value = layoutValue(raw);
      else {
        requireInput(typeof raw === "string" && raw.length <= 4000, "Invalid content value.");
        // photo keys (…img-N) must be https URLs or uploaded photos; everything else is plain text (the site renders it as text, never HTML)
        value = /\.img-\d+$/.test(key) ? photoValue(raw) : raw.replace(/\u0000/g, "").trim();
      }
      requireInput(value.length > 0, "Invalid content value.");
      db.prepare("INSERT INTO site_content (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .run(key, value, Date.now());
    }
  });
  res.json({ ok: true });
});

module.exports = { publicContent, adminContent, storeMedia };
