/* Editable page content: the owner can override the text and photos of the static pages
   (elements marked data-cms / data-cms-img in the HTML) from the admin panel.
   Public: GET /api/site-content  ->  { ok, content: { key: value } }
   Admin : PATCH /api/admin/site-content { changes: { key: "new text" | null } }   (null / "" = back to the page's own text) */
const express = require("express");
const { db } = require("../db");
const { atomic, requireInput } = require("../store");
const { imageUrl } = require("../product-fields");
const { requireOrigin } = require("./customer");

db.exec(`CREATE TABLE IF NOT EXISTS site_content (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`);

const KEY = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const publicContent = express.Router();
const adminContent = express.Router();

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
      requireInput(typeof raw === "string" && raw.length <= 4000, "Invalid content value.");
      // photo keys (…img-N) must be https URLs; everything else is plain text (the site renders it as text, never HTML)
      const value = /\.img-\d+$/.test(key) ? imageUrl(raw, requireInput) : raw.replace(/\u0000/g, "").trim();
      requireInput(value.length > 0, "Invalid content value.");
      db.prepare("INSERT INTO site_content (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .run(key, value, Date.now());
    }
  });
  res.json({ ok: true });
});

module.exports = { publicContent, adminContent };
