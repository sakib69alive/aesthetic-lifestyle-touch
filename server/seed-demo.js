/* Demo data for local testing: customers, orders, messages and reviews.
   Everything it adds has an id starting with "demo-", so nothing real is touched.
     node seed-demo.js           add demo data (safe to run again)
     node seed-demo.js --remove  delete only the demo data
   Stop the API server while running it so the database file isn't busy. */
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const crypto = require("node:crypto");

const db = new DatabaseSync(process.env.DATABASE_PATH || path.join(__dirname, "payments.sqlite"));
const DAY = 86400000, now = Date.now();
const has = t => db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t);

function remove(){
  /* delete every row that points at a demo order or demo customer, whatever table it lives in */
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name);
  const refs = parent => tables.flatMap(t => db.prepare("PRAGMA foreign_key_list(" + t + ")").all().filter(f => f.table === parent).map(f => [t, f.from]));
  const orderIds = db.prepare("SELECT id FROM orders WHERE id LIKE 'demo-%'").all().map(r => r.id);
  for (const id of orderIds) for (const [t, col] of refs("orders")) db.prepare("DELETE FROM " + t + " WHERE " + col + " = ?").run(id);
  db.exec("DELETE FROM orders WHERE id LIKE 'demo-%'");
  db.exec("DELETE FROM tickets WHERE id LIKE 'demo-%'");
  for (const id of db.prepare("SELECT id FROM customers WHERE id LIKE 'demo-%'").all().map(r => r.id))
    for (const [t, col] of refs("customers")) db.prepare("DELETE FROM " + t + " WHERE " + col + " = ?").run(id);
  if (has("custom_product_requests")) db.exec("DELETE FROM custom_product_requests WHERE id LIKE 'demo-%'");
  if (has("request_media")) db.exec("DELETE FROM request_media WHERE id LIKE 'de00de00%'");
  if (has("product_reviews")) db.exec("DELETE FROM product_reviews WHERE id LIKE 'demo-%'");
  db.exec("DELETE FROM customers WHERE id LIKE 'demo-%'");
  if (has("finance_data")){   // take out only the demo batches and setup costs; the owner's own finance data stays
    const row = db.prepare("SELECT rev, data FROM finance_data WHERE id = 1").get();
    if (row){ const cur = JSON.parse(row.data); cur.batches = (cur.batches || []).filter(b => !b.demo); cur.setup = (cur.setup || []).filter(x => !x.demo);
      if (!cur.batches.some(b => b.id === cur.activeId)) cur.activeId = cur.batches[0] ? cur.batches[0].id : null;
      db.prepare("UPDATE finance_data SET rev = ?, data = ?, updated_at = ? WHERE id = 1").run(row.rev + 1, JSON.stringify(cur), Date.now()); }
  }
  console.log("Demo data removed.");
}
if (process.argv.includes("--remove")){ remove(); process.exit(0); }
/* Safety: never mix demo rows into a store that already has real customers or orders (or in production). */
if (!process.argv.includes("--force")){
  const real = (t, c) => has(t) && db.prepare("SELECT COUNT(*) AS n FROM " + t + " WHERE " + c + " NOT LIKE 'demo-%'").get().n;
  if (process.env.NODE_ENV === "production" || real("orders", "id") > 0 || real("customers", "id") > 0){
    console.error("Refusing to add demo data: this database has real orders/customers (or NODE_ENV=production). Use --force only on a throw-away copy.");
    process.exit(1);
  }
}
remove();

const people = [
  ["Nusrat Jahan", "nusrat.demo@example.com", "01711000001", "Dhaka", "Dhanmondi"],
  ["Rafiq Ahmed", "rafiq.demo@example.com", "01811000002", "Dhaka", "Gulshan"],
  ["Tasnim Akter", "tasnim.demo@example.com", "01911000003", "Chattogram", "Panchlaish"],
  ["Imran Hossain", "imran.demo@example.com", "01611000004", "Sylhet", "Zindabazar"],
  ["Sadia Rahman", "sadia.demo@example.com", "01511000005", "Dhaka", "Mirpur"],
  ["Mahmud Hasan", "mahmud.demo@example.com", "01311000006", "Khulna", "Sonadanga"],
  ["Farhana Islam", "farhana.demo@example.com", "01411000007", "Rajshahi", "Boalia"],
  ["Arif Chowdhury", "arif.demo@example.com", "01711000008", "Dhaka", "Uttara"],
];
const pw = "scrypt:demo-account-not-for-login";
const ins = db.prepare("INSERT INTO customers (id,name,email,password_hash) VALUES (?,?,?,?)");
people.forEach((p, i) => ins.run("demo-c" + (i + 1), p[0], p[1], pw));

const products = db.prepare("SELECT id,name,price,sale_price FROM products WHERE enabled = 1 ORDER BY id LIMIT 14").all();
const STATUS = ["delivered", "delivered", "delivered", "shipped", "confirmed", "pending", "packed", "cancelled", "returned", "delivered"];
const PAY = ["cod", "online", "cod", "bkash", "cod", "nagad"];
let n = 0;
const hasOrderPay = has("order_payments");
for (let d = 27; d >= 0; d--){
  const count = d % 5 === 0 ? 0 : 1 + (d % 3);          // a few quiet days, some busier ones
  for (let k = 0; k < count; k++){
    n++;
    const pi = (n * 3 + k) % people.length, p = people[pi];
    const lines = [0, 1].slice(0, 1 + (n % 2)).map(j => { const pr = products[(n * 2 + j * 5) % products.length]; return { productId: pr.id, name: pr.name, qty: 1 + (n % 3 === 0 ? 1 : 0), color: "#0A0A0A", size: "", unitMinor: pr.sale_price ?? pr.price }; });
    const subtotal = lines.reduce((s, l) => s + l.qty * l.unitMinor, 0), tax = Math.round(subtotal * 0.08), shipping = p[3] === "Dhaka" ? 6000 : 12000, total = subtotal + tax + shipping;
    const status = d > 6 ? STATUS[n % STATUS.length] : (d > 2 ? ["confirmed", "packed", "shipped"][n % 3] : "pending");
    const pay = PAY[n % PAY.length], paid = status === "delivered" || pay === "online" || pay === "bkash" || pay === "nagad";
    const details = { customer: { name: p[0], email: p[1], phone: p[2] }, shippingAddress: { division: p[3], district: p[3], upazila: p[4], area: p[4], street: "House " + (10 + n) + ", Road " + (1 + n % 9), apartment: "", postal: "1200" }, deliveryMethod: "standard", couponCode: null, notes: "", items: lines, subtotal, discount: 0, shipping, tax, pointsRedeemed: 0 };
    const id = "demo-o" + String(n).padStart(3, "0"), at = now - d * DAY - (k + 1) * 3 * 3600000;
    db.prepare("INSERT INTO orders (id,status_token_hash,total_minor,status,payment_method,payment_status,details,created_at,client_ip) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id, crypto.createHash("sha256").update(id).digest("hex"), total, status, pay, paid && status !== "cancelled" ? "paid" : "unpaid", JSON.stringify(details), at, "10.0.0." + pi);
    lines.forEach((l, i) => db.prepare("INSERT INTO order_items (order_id,line_number,product_id,name,quantity,color,size,unit_minor) VALUES (?,?,?,?,?,?,?,?)").run(id, i + 1, l.productId, l.name, l.qty, l.color, l.size, l.unitMinor));
    db.prepare("INSERT INTO customer_orders VALUES (?,?)").run(id, "demo-c" + (pi + 1));
  }
}

const tickets = [
  ["Nusrat Jahan", "nusrat.demo@example.com", "Delivery time", "Hi, how many days will delivery take to Dhanmondi?"],
  ["Rafiq Ahmed", "rafiq.demo@example.com", "Gift wrapping", "Can you gift-wrap the Halo Desk Lamp with a note?"],
  ["Sadia Rahman", "sadia.demo@example.com", "Return a product", "The size didn't fit. How do I return it?"],
  ["Visitor", "visitor.demo@example.com", "Bulk order", "Do you offer a discount for 20+ pieces for an office?"],
];
tickets.forEach((t, i) => db.prepare("INSERT INTO tickets (id,name,email,subject,message,created_at) VALUES (?,?,?,?,?,?)").run("demo-t" + (i + 1), t[0], t[1], t[2], t[3], now - (i * 2 + 1) * 3600000 * 5));

if (has("custom_product_requests")){
  const rq = [["Nusrat Jahan", "nusrat.demo@example.com", "01711000001", "Walnut wood desk organiser", "A walnut desk organiser with 3 compartments and a phone slot.", "BDT 4,000-6,000", "Within 2 weeks", "submitted", null],
    ["Rafiq Ahmed", "rafiq.demo@example.com", "01811000002", "Ceramic coffee set", "Set of 4 matte ceramic mugs with a wooden tray, beige colour.", "BDT 8,000", "No rush", "under-review", null],
    ["Imran Hossain", "imran.demo@example.com", "01611000004", "Leather laptop sleeve", "13-inch tan leather sleeve with initials embossed.", "BDT 5,000", "This week", "quoted", 450000]];
  const cols = db.prepare("PRAGMA table_info(custom_product_requests)").all().map(c => c.name);
  for (const c of ["links", "photos"]) if (!cols.includes(c)) db.exec("ALTER TABLE custom_product_requests ADD COLUMN " + c + " TEXT");
  rq.forEach((r, i) => db.prepare("INSERT INTO custom_product_requests (id,customer_id,name,email,description,budget,urgency,status,quotation_minor,created_at,phone,product_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run("demo-q" + (i + 1), null, r[0], r[1], r[4], r[5], r[6], r[7], r[8], now - (i + 1) * DAY, r[2], r[3]));
}
db.prepare("UPDATE custom_product_requests SET links = ? WHERE id = ?").run(JSON.stringify([{ platform: "instagram", url: "https://www.instagram.com/p/demo1/" }, { platform: "tiktok", url: "https://www.tiktok.com/@demo/video/1" }]), "demo-q1");
/* two small sample photos (generated PNGs) so the photo thumbnails can be checked in the admin */
const zlib = require("node:zlib");
function samplePng(r, g, b){
  const w = 96, h = 96, raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++){ raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++){ const o = y * (w * 3 + 1) + 1 + x * 3, f = (x + y) / (w + h); raw[o] = r * (1 - f * .5); raw[o + 1] = g * (1 - f * .5); raw[o + 2] = b * (1 - f * .5); } }
  const crc = buf => { let c, t = []; for (let n = 0; n < 256; n++){ c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let v = 0xffffffff; for (const x of buf) v = t[(v ^ x) & 255] ^ (v >>> 8); return (v ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
db.exec("CREATE TABLE IF NOT EXISTS request_media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL, created_at INTEGER NOT NULL)");
const demoPhotos = [["de00de00de00de00de00de00de00de01", [201, 160, 110]], ["de00de00de00de00de00de00de00de02", [120, 140, 170]]].map(([id, c]) => { db.prepare("INSERT OR REPLACE INTO request_media (id,mime,data,created_at) VALUES (?,?,?,?)").run(id, "image/png", samplePng(...c), now); return id; });
db.prepare("UPDATE custom_product_requests SET photos = ? WHERE id = ?").run(JSON.stringify(demoPhotos), "demo-q1");
db.prepare("UPDATE custom_product_requests SET links = ? WHERE id = ?").run(JSON.stringify([{ platform: "youtube", url: "https://youtu.be/demo2" }]), "demo-q2");
if (has("product_reviews")){
  const rv = [["Beautiful quality, exactly like the photos.", 5, "approved"], ["Good, but delivery was a day late.", 4, "approved"], ["Sound is great. Packaging could be better.", 4, "pending"], ["Love it! Third time ordering.", 5, "pending"], ["Colour slightly different from the picture.", 3, "approved"]];
  rv.forEach((r, i) => db.prepare("INSERT INTO product_reviews (id,product_id,customer_id,rating,text,photos,status,pinned,reply,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run("demo-r" + (i + 1), products[i].id, "demo-c" + (i + 1), r[1], r[0], "[]", r[2], i === 0 ? 1 : 0, null, now - (i + 1) * DAY));
}
/* Finance demo: three batches (two real, one estimate) with dates relative to today, added NEXT TO any batches the owner already has (tagged demo, removed by --remove). */
db.exec("CREATE TABLE IF NOT EXISTS finance_data (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL)");
{
  const iso = o => { const d = new Date(Date.now() + o * DAY); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const E = (i, cat, amount, off, note, pid = "") => ({ id: "de" + i, category: cat, amount, date: iso(off), note, productId: pid });
  const S = (i, pid, qty, price, off, status = "delivered", extra = {}) => ({ id: "ds" + i, productId: pid, qty, price, discount: 0, date: iso(off), status, ...extra });
  const base = { hidden: false, returnRate: 5, codRate: 1, allocBy: "value", recoverSetup: false, budget: { product: 50, shipping: 15, ads: 20, packaging: 4, courier: 3, other: 3, reserve: 5 }, limits: {}, warnAt: 80 };
  const doc = { v: 1, demo: true, activeId: "db1", setup: [
      { id: "du1", name: "Website deploy", amount: 6000, date: iso(-40), monthly: false },
      { id: "du2", name: "Domain name", amount: 1200, date: iso(-40), monthly: false },
      { id: "du3", name: "Database subscription", amount: 1500, date: iso(-35), monthly: true }],
    batches: [
      { ...base, id: "db1", name: "Batch 1 — Eid collection", status: "active", capital: 100000, target: 150000, days: 30, startDate: iso(-24), createdAt: now,
        products: [{ id: "dp1", name: "Aura Headphones", units: 50, unitCost: 800, weight: 0.4, myPrice: 1900 }, { id: "dp2", name: "Halo Desk Lamp", units: 30, unitCost: 500, weight: 1.2, myPrice: 1500 }, { id: "dp3", name: "Dune Vase", units: 40, unitCost: 300, weight: 0.8, myPrice: 900 }],
        expenses: [E(1, "shipping", 6000, -22, "Cargo from China"), E(2, "ads", 8000, -20, "Facebook ads, week 1"), E(3, "packaging", 1800, -19, "Gift boxes", "dp2"), E(4, "ads", 9000, -13, "TikTok ads"), E(5, "courier", 1200, -9, "Pathao charges"), E(6, "ads", 5000, -4, "Retargeting ads"), E(7, "other", 1500, -2, "Product photos")],
        sales: [S(1, "dp1", 6, 1900, -19), S(2, "dp2", 4, 1500, -17), S(3, "dp1", 9, 1900, -15), S(4, "dp3", 8, 900, -14), S(5, "dp1", 5, 1900, -11), S(6, "dp2", 3, 1500, -10, "returned", { returnCost: 150 }), S(7, "dp3", 10, 900, -8), S(8, "dp1", 7, 1850, -6), S(9, "dp2", 6, 1500, -5), S(10, "dp3", 7, 900, -3), S(11, "dp1", 4, 1900, -1), S(12, "dp2", 5, 1500, 0, "pending"), S(13, "dp1", 3, 1900, 0, "pending")] },
      { ...base, id: "db2", name: "Batch 2 — Winter watches", status: "active", capital: 60000, target: 95000, days: 25, startDate: iso(-6), createdAt: now,
        products: [{ id: "dp4", name: "Orbit Watch", units: 30, unitCost: 1400, weight: 0.2, myPrice: 2800 }],
        expenses: [E(21, "shipping", 3500, -5, "Air cargo"), E(22, "ads", 4000, -3, "Instagram ads")],
        sales: [S(21, "dp4", 3, 2800, -2), S(22, "dp4", 2, 2800, -1, "pending")] },
      { ...base, id: "db3", name: "Batch 3 — Ramadan plan", status: "planning", capital: 150000, target: 240000, days: 40, startDate: iso(30), createdAt: now,
        products: [{ id: "dp5", name: "Tray Charger", units: 80, unitCost: 650, weight: 0.3, myPrice: 0 }, { id: "dp6", name: "Orbit Watch", units: 40, unitCost: 1400, weight: 0.2, myPrice: 0 }],
        expenses: [E(31, "shipping", 9000, 31, "Planned cargo"), E(32, "ads", 20000, 33, "Planned ads")], sales: [] }] };
  const row = db.prepare("SELECT rev, data FROM finance_data WHERE id = 1").get();
  const cur = row ? JSON.parse(row.data) : { v: 1, activeId: null, batches: [], setup: [] };
  cur.batches = (cur.batches || []).filter(b => !b.demo).concat(doc.batches.map(b => ({ ...b, demo: true })));
  cur.setup = (cur.setup || []).filter(x => !x.demo).concat(doc.setup.map(x => ({ ...x, demo: true })));
  if (!cur.activeId || !cur.batches.some(b => b.id === cur.activeId)) cur.activeId = doc.activeId;
  db.prepare("INSERT INTO finance_data (id, rev, data, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, data = excluded.data, updated_at = excluded.updated_at")
    .run((row ? row.rev : 0) + 1, JSON.stringify(cur), now);
}
console.log(`Demo data added: ${people.length} customers, ${n} orders, ${tickets.length} messages, reviews. Remove with: node seed-demo.js --remove`);
