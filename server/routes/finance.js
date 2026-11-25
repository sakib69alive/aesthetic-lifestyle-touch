/* Finance (business model): the owner's batches, products, costs, sales and budget, kept as one JSON document.
   GET /api/admin/finance             -> { ok, rev, data }          (data is null until the owner saves something)
   PATCH /api/admin/finance { rev, data } -> { ok, rev }             (409 if someone saved in between: reload and retry)
   Admin only (mounted behind the admin session check). The numbers are worked out in the browser, so the server only
   checks that the document is a sensible size and shape. */
const express = require("express");
const { db } = require("../db");
const { insertProduct } = require("../catalog-write");
const { atomic, requireInput } = require("../store");
const { requireOrigin } = require("./customer");

const adminFinance = express.Router();
const MAX_BYTES = 900 * 1024;

db.exec(`CREATE TABLE IF NOT EXISTS finance_data (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`);

adminFinance.get("/finance", (req, res) => {
  const row = db.prepare("SELECT rev, data FROM finance_data WHERE id = 1").get();
  res.json({ ok: true, rev: row ? row.rev : 0, data: row ? JSON.parse(row.data) : null });
});

function saveFinance(req, res){
  const { rev, data } = req.body || {};
  requireInput(Number.isInteger(rev) && rev >= 0, "Invalid revision.");
  requireInput(data && typeof data === "object" && !Array.isArray(data) && Array.isArray(data.batches) && data.batches.length <= 100, "Invalid finance data.");
  const text = JSON.stringify(data);
  requireInput(Buffer.byteLength(text) <= MAX_BYTES, "Finance data is too large.");
  const sync = req.body.catalogProduct;
  const result = atomic(() => {
    const current = db.prepare("SELECT rev FROM finance_data WHERE id = 1").get();
    requireInput((current?.rev || 0) === rev, "Finance changed in another tab. Reload and try again.", 409);
    let webId;
    if (sync){
      const batch = data.batches.find(b => b?.id === sync.batchId);
      const item = batch?.products?.find(p => p.id === sync.id);
      requireInput(item && typeof item.name === "string" && item.name.trim() && !item.webId, "Invalid finance product.");
      const matches = db.prepare("SELECT id FROM products WHERE trim(name) = ? COLLATE NOCASE LIMIT 2").all(item.name.trim());
      requireInput(matches.length < 2, "Several products have this name. Select the correct website product.");
      webId = String(matches[0]?.id ?? insertProduct({ name: item.name, img: item.img, price: sync.price, stock: item.units, enabled: false }));
      item.webId = webId;
    }
    db.prepare("INSERT INTO finance_data (id, rev, data, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, data = excluded.data, updated_at = excluded.updated_at")
      .run(rev + 1, JSON.stringify(data), Date.now());
    return { ok: true, rev: rev + 1, webId };
  });
  res.json(result);
}
adminFinance.patch("/finance", requireOrigin, saveFinance);
adminFinance.patch("/finance/catalog-product", requireOrigin, saveFinance);

module.exports = { adminFinance };
