const { db } = require("./db");
const { randomUUID, randomBytes, createHash } = require("node:crypto");
const catalog = require("./products.json");

db.exec(`
  CREATE TABLE IF NOT EXISTS inventory (
    product_id INTEGER PRIMARY KEY,
    stock INTEGER NOT NULL CHECK(stock >= 0)
  );
  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES admin_users(id),
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_lockouts (
    email TEXT PRIMARY KEY,
    failures INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_payments (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    tran_id TEXT NOT NULL UNIQUE REFERENCES transactions(tran_id)
  );
`);

const products = new Map(catalog.map(product => [product.id, product]));
const seed = db.prepare("INSERT OR IGNORE INTO inventory VALUES (?, ?)");
for (const product of catalog) seed.run(product.id, product.stock);

function atomic(work){
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const insertLine = db.prepare("INSERT INTO order_items VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
function saveOrderLines(orderId, lines){
  lines.forEach((line, index) => {
    insertLine.run(orderId, index + 1, line.productId, line.name, line.qty, line.color, line.size, line.unitMinor);
  });
}

// Backfill orders created before individual order items were stored.
atomic(() => {
  const legacy = db.prepare("SELECT id, details FROM orders WHERE NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = orders.id)").all();
  for (const order of legacy) saveOrderLines(order.id, JSON.parse(order.details).items);
});

function requireInput(condition, message, status = 400){
  if (condition) return;
  throw Object.assign(new Error(message), { status });
}

function field(value, max, label, optional = false){
  if (optional && (value == null || value === "")) return "";
  requireInput(typeof value === "string" && value.trim().length > 0 && value.length <= max, "Invalid " + label + ".");
  return value.trim();
}

function email(value){
  const normalized = field(value, 254, "email").toLowerCase();
  requireInput(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized), "Invalid email.");
  return normalized;
}

function token(){
  return randomBytes(32).toString("base64url");
}

function hash(value){
  return createHash("sha256").update(value).digest("hex");
}

function createOrder(body){
  const { customer, shippingAddress, deliveryMethod, paymentMethod, couponCode, notes, items } = body;
  const buyer = {
    name: field(customer?.name, 120, "customer name"),
    email: email(customer?.email),
    phone: field(customer?.phone, 24, "phone"),
  };
  requireInput(/^\+?[\d ()-]{7,24}$/.test(buyer.phone) && buyer.phone.replace(/\D/g, "").length >= 7, "Invalid phone.");
  const address = {};
  for (const key of ["division", "district", "upazila", "area", "street", "apartment", "postal"]){
    address[key] = field(shippingAddress?.[key], 160, key, key === "apartment");
  }
  const method = { "Cash on Delivery": "cod", "Online Payment": "online" };
  const payment = Object.hasOwn(method, paymentMethod) ? method[paymentMethod] : paymentMethod;
  requireInput(["cod", "online"].includes(payment), "Invalid payment method.");
  requireInput(["standard", "express"].includes(deliveryMethod), "Invalid delivery method.");
  const coupon = field(couponCode, 40, "coupon", true).toUpperCase();
  requireInput(!coupon || coupon === "WELCOME10", "Invalid coupon.");
  requireInput(Array.isArray(items) && items.length > 0 && items.length <= 50, "Invalid order items.");
  const orderNotes = field(notes, 1000, "notes", true);
  const lines = items.map(item => {
    const product = products.get(item?.productId);
    requireInput(product && Number.isInteger(item.qty) && item.qty > 0 && item.qty <= 100, "Invalid order item.");
    const color = field(item.color, 40, "color", true);
    const size = field(item.size, 40, "size", true);
    requireInput(!color || product.colors?.includes(color), "Invalid color.");
    requireInput(!size || product.sizes?.includes(size), "Invalid size.");
    return { productId: product.id, name: product.name, qty: item.qty, color, size, unitMinor: Math.round((product.salePrice ?? product.price) * 100) };
  });

  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitMinor, 0);
  const discount = coupon ? Math.round(subtotal / 10) : 0;
  const discounted = subtotal - discount;
  const dhaka = address.district === "Dhaka";
  const shipping = discounted >= 1500000 ? 0 : (deliveryMethod === "standard" ? (dhaka ? 60 : 120) : (dhaka ? 120 : 200)) * 100;
  const tax = Math.round(discounted * 8 / 100);
  const total = discounted + shipping + tax;
  const id = randomUUID();
  const statusToken = token();
  atomic(() => {
    const reserve = db.prepare("UPDATE inventory SET stock = stock - ? WHERE product_id = ? AND stock >= ?");
    for (const line of lines){
      requireInput(reserve.run(line.qty, line.productId, line.qty).changes === 1, "Insufficient stock.", 409);
    }
    const details = { customer: buyer, shippingAddress: address, deliveryMethod, couponCode: coupon, notes: orderNotes, items: lines, subtotal, discount, shipping, tax };
    db.prepare("INSERT INTO orders (id,status_token_hash,total_minor,payment_method,details,created_at) VALUES (?,?,?,?,?,?)")
      .run(id, hash(statusToken), total, payment, JSON.stringify(details), Date.now());
    saveOrderLines(id, lines);
  });
  return { ok: true, orderId: id, total: total / 100, token: statusToken };
}

module.exports = { atomic, requireInput, field, email, token, hash, createOrder };
