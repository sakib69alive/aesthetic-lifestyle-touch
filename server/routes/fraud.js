/* Fraud shield: the owner's block list.
   GET  /api/admin/blocklist                       -> { ok, blocked: [{ kind, value, reason, createdAt }] }
   POST /api/admin/blocklist        { kind, value, reason? }   (kind: ip | phone | email)
   POST /api/admin/blocklist/remove { kind, value }
   An order whose address, phone number or e-mail is on the list is refused with a generic message (see createOrder). */
const express = require("express");
const { db } = require("../db");
const { requireInput, blockKey } = require("../store");
const { requireOrigin } = require("./customer");

const adminFraud = express.Router();
const KINDS = ["ip", "phone", "email"];

function entry(body){
  requireInput(body && KINDS.includes(body.kind), "Choose what to block: ip, phone or email.");
  const value = blockKey(body.kind, body.value);
  requireInput(value.length >= 4 && value.length <= 120, "That value looks too short.");
  if (body.kind === "email") requireInput(/^[^\s@]+@[^\s@]+$/.test(value), "Invalid e-mail.");
  return { kind: body.kind, value };
}

adminFraud.get("/blocklist", (req, res) => {
  const blocked = db.prepare("SELECT kind, value, reason, created_at AS createdAt FROM blocklist ORDER BY created_at DESC LIMIT 500").all();
  res.json({ ok: true, blocked });
});
adminFraud.post("/blocklist", requireOrigin, (req, res) => {
  const { kind, value } = entry(req.body);
  const reason = typeof req.body.reason === "string" ? req.body.reason.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 200) : "";
  requireInput(db.prepare("SELECT COUNT(*) AS n FROM blocklist").get().n < 2000, "The block list is full.");
  db.prepare("INSERT INTO blocklist (kind, value, reason, created_at) VALUES (?,?,?,?) ON CONFLICT(kind, value) DO UPDATE SET reason = excluded.reason").run(kind, value, reason, Date.now());
  res.json({ ok: true });
});
adminFraud.post("/blocklist/remove", requireOrigin, (req, res) => {
  const { kind, value } = entry(req.body);
  db.prepare("DELETE FROM blocklist WHERE kind = ? AND value = ?").run(kind, value);
  res.json({ ok: true });
});

module.exports = { adminFraud };
