/* Data backups (admin only).
   One backup = a complete, consistent copy of the whole database file while the site keeps running. The database holds
   everything: accounts and customers, orders, products and their details, the product photos you uploaded, the text and layout
   you changed on the website, discount codes, reviews, messages, product requests and Finance.
   GET    /api/admin/backups          -> { ok, backups: [{ name, kind, size, createdAt }], nextAutoAt }
   POST   /api/admin/backups          -> makes a backup now -> { ok, backup, counts }
   GET    /api/admin/backups/:name    -> downloads the file
   DELETE /api/admin/backups/:name    -> deletes that file
   A weekly automatic backup runs from server.js (startAutoBackup). Backup files are private: keep them off public places. */
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync, backup } = require("node:sqlite");
const { db } = require("../db");
const { requireInput } = require("../store");
const { requireOrigin } = require("./customer");
const { log } = require("../log");

const adminBackup = express.Router();
const NAME = /^(manual|auto)-\d{8}-\d{6}\.sqlite$/;
const WEEK = 7 * 24 * 3600 * 1000, KEEP_AUTO = 12;
const dir = () => process.env.BACKUP_DIR || path.join(__dirname, "..", "backups");
const TABLES = ["customers", "orders", "order_items", "products", "media", "request_media", "site_content", "finance_data", "tickets", "product_reviews", "coupons", "custom_product_requests", "customer_addresses"];

function counts(conn){
  const out = {};
  for (const t of TABLES){ try { out[t] = conn.prepare("SELECT COUNT(*) AS n FROM " + t).get().n; } catch { /* table not created yet */ } }
  return out;
}
const stamp = d => d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") + "-" + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0") + String(d.getSeconds()).padStart(2, "0");
const parse = name => { const m = /^(manual|auto)-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.sqlite$/.exec(name); return m ? { kind: m[1], at: new Date(+m[2], +m[3] - 1, +m[4], +m[5], +m[6], +m[7]).getTime() } : null; };

function list(){
  let files = [];
  try { files = fs.readdirSync(dir()); } catch { return []; }
  return files.filter(f => NAME.test(f)).map(name => { const st = fs.statSync(path.join(dir(), name)), p = parse(name); return { name, kind: p.kind, size: st.size, createdAt: p.at }; }).sort((a, b) => b.createdAt - a.createdAt);
}

/* copies the live database, then checks the copy: it must pass SQLite's own integrity check and hold the same rows */
async function createBackup(kind = "manual"){
  await fs.promises.mkdir(dir(), { recursive: true, mode: 0o700 });
  let name = kind + "-" + stamp(new Date()) + ".sqlite", n = 1;
  while (fs.existsSync(path.join(dir(), name))) name = kind + "-" + stamp(new Date(Date.now() + 1000 * n++)) + ".sqlite";
  const file = path.join(dir(), name);
  const before = counts(db);
  try {
    await backup(db, file);
    const copy = new DatabaseSync(file, { readOnly: true });
    let after;
    try {
      requireInput(copy.prepare("PRAGMA quick_check").get().quick_check === "ok", "The backup copy failed its integrity check.", 500);
      after = counts(copy);
    } finally { copy.close(); }
    for (const t of Object.keys(before)) requireInput((after[t] ?? -1) >= before[t], "The backup is missing rows from " + t + ".", 500);   // rows added while copying are fine, rows missing are not
    await fs.promises.chmod(file, 0o600).catch(() => {});
    if (kind === "auto") for (const old of list().filter(b => b.kind === "auto").slice(KEEP_AUTO)) fs.rmSync(path.join(dir(), old.name), { force: true });
    const st = fs.statSync(file);
    return { backup: { name, kind, size: st.size, createdAt: parse(name).at }, counts: after };
  } catch (error){
    fs.rmSync(file, { force: true });   // never keep a half-written backup
    throw error;
  }
}

adminBackup.get("/backups", (req, res) => {
  const backups = list(), lastAuto = backups.find(b => b.kind === "auto"), latest = backups[0];
  res.json({ ok: true, backups, nextAutoAt: (lastAuto ? lastAuto.createdAt : Date.now()) + WEEK, latestAt: latest ? latest.createdAt : null });
});
adminBackup.post("/backups", requireOrigin, async (req, res, next) => {
  try { const r = await createBackup("manual"); log("info", "backup_manual"); res.status(201).json({ ok: true, ...r }); } catch (error){ next(error); }
});
adminBackup.get("/backups/:name", (req, res) => {
  requireInput(NAME.test(req.params.name), "Backup not found.", 404);
  const file = path.join(dir(), req.params.name);
  requireInput(fs.existsSync(file), "Backup not found.", 404);
  res.download(file, req.params.name);
});
adminBackup.delete("/backups/:name", requireOrigin, (req, res) => {
  requireInput(NAME.test(req.params.name), "Backup not found.", 404);
  fs.rmSync(path.join(dir(), req.params.name), { force: true });
  res.json({ ok: true });
});

/* weekly automatic backup: checks when the server starts and every few hours after that */
function startAutoBackup(){
  const check = () => {
    const newest = list()[0];
    if (newest && Date.now() - newest.createdAt < WEEK) return;
    createBackup("auto").then(() => log("info", "backup_auto")).catch(() => log("error", "backup_auto_failed"));
  };
  setTimeout(check, 15000).unref();
  setInterval(check, 6 * 3600 * 1000).unref();
}

module.exports = { adminBackup, createBackup, startAutoBackup, listBackups: list };
