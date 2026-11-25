const { db } = require("./db");
const { randomUUID, randomBytes, createHash } = require("node:crypto");
const catalog = require("./products.json");
const { readMetadata, editableMetadata, publicCatalogText } = require("./product-fields");
const { notifyOrder } = require("./mail");
const { checkoutSettings, wallets } = require("./checkout-settings");

db.exec(`
  CREATE TABLE IF NOT EXISTS delivery_receipts (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    delivered_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS refunds (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    amount_minor INTEGER NOT NULL,
    reference TEXT NOT NULL UNIQUE,
    recorded_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coupons (
    code TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK(type IN ('percentage','fixed','free-shipping')),
    value REAL NOT NULL,
    min_purchase INTEGER NOT NULL DEFAULT 0,
    max_discount INTEGER,
    expires_at INTEGER,
    usage_limit INTEGER,
    used_count INTEGER NOT NULL DEFAULT 0,
    customer_id TEXT,
    enabled INTEGER NOT NULL DEFAULT 1
  );
  INSERT OR IGNORE INTO coupons(code,type,value) VALUES ('WELCOME10','percentage',10);
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    price INTEGER NOT NULL,
    sale_price INTEGER,
    colors TEXT NOT NULL,
    sizes TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS product_reviews (
    id TEXT PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    customer_id TEXT NOT NULL REFERENCES customers(id),
    rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
    text TEXT NOT NULL,
    photos TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
    pinned INTEGER NOT NULL DEFAULT 0,
    reply TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE(product_id, customer_id)
  );
  CREATE INDEX IF NOT EXISTS reviews_product_status ON product_reviews(product_id,status);
  CREATE TABLE IF NOT EXISTS review_votes (
    review_id TEXT NOT NULL REFERENCES product_reviews(id),
    voter TEXT NOT NULL,
    PRIMARY KEY(review_id, voter)
  );
  CREATE TABLE IF NOT EXISTS coupon_redemptions (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    code TEXT NOT NULL REFERENCES coupons(code)
  );
  CREATE TABLE IF NOT EXISTS loyalty_ledger (
    order_id TEXT NOT NULL REFERENCES orders(id),
    customer_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    points INTEGER NOT NULL,
    PRIMARY KEY (order_id, kind)
  );
  CREATE INDEX IF NOT EXISTS loyalty_owner ON loyalty_ledger(customer_id);
  CREATE TABLE IF NOT EXISTS scratch_cards (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    customer_id TEXT NOT NULL,
    result TEXT
  );
  CREATE INDEX IF NOT EXISTS scratch_owner ON scratch_cards(customer_id);
  CREATE TABLE IF NOT EXISTS return_requests (
    order_id TEXT PRIMARY KEY REFERENCES orders(id),
    customer_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL
  );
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

/* Fraud shield: every order remembers the address it came from, and the owner can block an address, a phone number
   or an e-mail so it can no longer place orders. */
db.exec(`CREATE TABLE IF NOT EXISTS blocklist (
  kind TEXT NOT NULL CHECK(kind IN ('ip','phone','email')),
  value TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY(kind, value)
)`);
if (!db.prepare("PRAGMA table_info(orders)").all().some(column => column.name === "client_ip")){
  db.exec("ALTER TABLE orders ADD COLUMN client_ip TEXT");
}
/* The same person writes a number many ways (+880 1712…, 01712…, 017 12…): compare the last 10 digits. */
function blockKey(kind, value){
  const v = String(value ?? "").trim();
  if (kind === "phone") return v.replace(/\D/g, "").slice(-10);
  if (kind === "email") return v.toLowerCase();
  return v.toLowerCase();
}
function isBlocked({ ip, phone, email }){
  const find = db.prepare("SELECT 1 FROM blocklist WHERE kind = ? AND value = ?");
  return Boolean((ip && find.get("ip", blockKey("ip", ip))) || (phone && find.get("phone", blockKey("phone", phone))) || (email && find.get("email", blockKey("email", email))));
}

atomic(() => {
  if (!db.prepare("PRAGMA table_info(products)").all().some(column => column.name === "metadata")){
    db.exec("ALTER TABLE products ADD COLUMN metadata TEXT");
  }
  const seedMetadata = db.prepare("UPDATE products SET metadata = ? WHERE id = ? AND metadata IS NULL");
  const seedProduct = db.prepare("INSERT OR IGNORE INTO products(id,name,price,sale_price,colors,sizes) VALUES (?,?,?,?,?,?)");
  const seedStock = db.prepare("INSERT OR IGNORE INTO inventory VALUES (?, ?)");
  for (const item of catalog){
    seedProduct.run(item.id, item.name, Math.round(item.price * 100), item.salePrice == null ? null : Math.round(item.salePrice * 100),
      JSON.stringify(item.colors || []), JSON.stringify(item.sizes || []));
    seedStock.run(item.id, item.stock);
    seedMetadata.run(JSON.stringify({ ...editableMetadata(item, requireInput, field), rating: item.rating, reviews: item.reviews }), item.id);
  }
});

function readProducts(includeDisabled = false){
  return db.prepare(`SELECT p.*, inventory.stock, COALESCE(r.rating, json_extract(p.metadata,'$.rating'), 0) AS actual_rating, COALESCE(r.count, json_extract(p.metadata,'$.reviews'), 0) AS actual_reviews
    FROM products p JOIN inventory ON inventory.product_id = p.id
    LEFT JOIN (SELECT product_id, ROUND(AVG(rating),1) AS rating, COUNT(*) AS count
      FROM product_reviews WHERE status = 'approved' GROUP BY product_id) r ON r.product_id = p.id
    WHERE p.enabled = 1 OR ? ORDER BY p.id`)
    .all(Number(includeDisabled)).map(row => {
    const product = {
      id: row.id, name: row.name, price: row.price / 100, salePrice: row.sale_price === null ? null : row.sale_price / 100,
      colors: JSON.parse(row.colors), sizes: JSON.parse(row.sizes), stock: row.stock, ...readMetadata(row), rating: row.actual_rating, reviews: row.actual_reviews, };
    return includeDisabled ? { ...product, enabled: Boolean(row.enabled) } : publicCatalogText(product);
  });
}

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

const onlineExpiryMs = 30 * 60 * 1000;

function restockOrder(orderId){
  const restock = db.prepare("UPDATE inventory SET stock = stock + ? WHERE product_id = ?");
  const lines = db.prepare("SELECT product_id, quantity FROM order_items WHERE order_id = ?").all(orderId);
  for (const line of lines) restock.run(line.quantity, line.product_id);
}

function loyaltyBalance(customerId){
  return db.prepare("SELECT COALESCE(SUM(points),0) AS points FROM loyalty_ledger WHERE customer_id = ?").get(customerId).points;
}

function addLoyalty(orderId, customerId, kind, points){
  if (points !== 0) db.prepare("INSERT OR IGNORE INTO loyalty_ledger VALUES (?,?,?,?)").run(orderId, customerId, kind, points);
}

function releaseOrderBenefits(orderId){
  const redemption = db.prepare("DELETE FROM coupon_redemptions WHERE order_id = ? RETURNING code").get(orderId);
  if (redemption) db.prepare("UPDATE coupons SET used_count = used_count - 1 WHERE code = ? AND used_count > 0").run(redemption.code);
  const ledger = db.prepare("SELECT customer_id, kind, points FROM loyalty_ledger WHERE order_id = ? AND kind IN ('spent','earned')").all(orderId);
  for (const entry of ledger) addLoyalty(orderId, entry.customer_id, "reverse-" + entry.kind, -entry.points);
}

function awardDelivery(order){
  const owner = db.prepare("SELECT customer_id FROM customer_orders WHERE order_id = ?").get(order.id);
  if (!owner) return;
  addLoyalty(order.id, owner.customer_id, "earned", Math.floor(order.total_minor / 10000));
  db.prepare("INSERT OR IGNORE INTO scratch_cards(order_id,customer_id) VALUES (?,?)").run(order.id, owner.customer_id);
}

function expireOnlineOrders(now = Date.now()){
  const orders = atomic(() => {
    const expired = db.prepare(`UPDATE orders SET status = 'cancelled' WHERE payment_method = 'online'
      AND payment_status = 'unpaid' AND status = 'pending' AND created_at <= ? RETURNING id`).all(now - onlineExpiryMs);
    for (const { id } of expired){
      db.prepare("DELETE FROM order_payments WHERE order_id = ?").run(id);
      restockOrder(id);
      releaseOrderBenefits(id);
    }
    return expired;
  });
  for (const { id } of orders) notifyOrder("order.status_changed", id);
  return orders.length;
}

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

function quoteCoupon(code, subtotal, customerId){
  if (!code) return { offer: null, discount: 0 };
  const offer = db.prepare("SELECT * FROM coupons WHERE code = ? AND enabled = 1").get(code);
  requireInput(offer && (offer.expires_at === null || offer.expires_at > Date.now()) &&
    (offer.usage_limit === null || offer.used_count < offer.usage_limit) &&
    (offer.customer_id === null || offer.customer_id === customerId) &&
    subtotal >= offer.min_purchase, "Coupon unavailable.");
  const requested = offer.type === "percentage" ? Math.round(subtotal * offer.value / 100) :
    offer.type === "fixed" ? offer.value : 0;
  return { offer, discount: Math.min(subtotal, requested, offer.max_discount ?? subtotal) };
}

function previewCoupon(body, customerId = null){
  const code = field(body?.code, 40, "coupon").toUpperCase();
  const subtotal = body?.subtotal;
  requireInput(typeof subtotal === "number" && Number.isFinite(subtotal) && subtotal >= 0 &&
    subtotal <= Number.MAX_SAFE_INTEGER / 100 && Number(subtotal.toFixed(2)) === subtotal, "Invalid subtotal.");
  const { offer, discount } = quoteCoupon(code, Math.round(subtotal * 100), customerId);
  const freeShipping = offer.type === "free-shipping";
  const preview = { ok: true, type: offer.type, discountBDT: discount / 100, freeShipping };
  if (freeShipping && offer.max_discount !== null) preview.maxShippingDiscountBDT = offer.max_discount / 100;
  return preview;
}

function createOrder(body, customerId = null, meta = {}){
  const { customer, shippingAddress, deliveryMethod, paymentMethod, couponCode, notes, items, walletTransactionId, walletSenderNumber, points = 0 } = body;
  const buyer = {
    name: field(customer?.name, 120, "customer name"),
    email: email(customer?.email),
    phone: field(customer?.phone, 24, "phone"),
  };
  requireInput(/^\+?[\d ()-]{7,24}$/.test(buyer.phone) && buyer.phone.replace(/\D/g, "").length >= 7, "Invalid phone.");
  requireInput(!isBlocked({ ip: meta.ip, phone: buyer.phone, email: buyer.email }), "We couldn't place this order. Please contact us if you think this is a mistake.", 403);
  const methodId = field(deliveryMethod, 32, "delivery method");
  const address = methodId === "pickup" ? null : {};
  if (address){
    for (const key of ["division", "district", "upazila", "area", "street", "apartment", "postal"]){
      address[key] = field(shippingAddress?.[key], 160, key, key === "apartment");
    }
  }
  const method = { "Cash on Delivery": "cod", "Online Payment": "online" };
  requireInput(typeof paymentMethod === "string", "Invalid payment method.");
  const payment = Object.hasOwn(method, paymentMethod) ? method[paymentMethod] : paymentMethod;
  requireInput(["cod", "online", ...wallets].includes(payment), "Invalid payment method.");
  const isWallet = wallets.includes(payment);
  const reference = isWallet ? field(walletTransactionId, 40, "wallet transaction ID").toUpperCase() : null;
  requireInput(!isWallet || /^[A-Z0-9]{6,40}$/.test(reference), "Invalid wallet transaction ID.");
  const senderRaw = isWallet ? field(walletSenderNumber, 20, "wallet number") : null;
  requireInput(!isWallet || /^(\+?880|0)1[3-9]\d{8}$/.test(senderRaw.replace(/[\s-]/g, "")), "Enter the mobile number you paid from.");
  const sender = isWallet ? "0" + senderRaw.replace(/\D/g, "").slice(-10) : null;
  const coupon = field(couponCode, 40, "coupon", true).toUpperCase();
  requireInput(Array.isArray(items) && items.length > 0 && items.length <= 50, "Invalid order items.");
  const orderNotes = field(notes, 1000, "notes", true);
  const id = randomUUID();
  const statusToken = token();
  const breakdown = atomic(() => {
    const settings = checkoutSettings();
    requireInput(settings.paymentMethods[isWallet ? "wallet" : payment], "This payment method is not available right now.");
    const delivery = settings.deliveryMethods.find(item => item.id === methodId && item.enabled);
    requireInput(delivery, "Delivery method unavailable.");
    const recipient = isWallet ? settings.walletNumbers[payment] : null;
    requireInput(!isWallet || recipient, "Wallet payment unavailable.");
    const findProduct = db.prepare("SELECT * FROM products WHERE id = ? AND enabled = 1");
    const lines = items.map(item => {
      const product = Number.isSafeInteger(item?.productId) ? findProduct.get(item.productId) : null;
      requireInput(product && Number.isInteger(item.qty) && item.qty > 0 && item.qty <= 100, "Invalid order item.");
      const color = field(item.color, 40, "color", true);
      const size = field(item.size, 40, "size", true);
      requireInput(!color || JSON.parse(product.colors).includes(color), "Invalid color.");
      requireInput(!size || JSON.parse(product.sizes).includes(size), "Invalid size.");
      return { productId: product.id, name: product.name, qty: item.qty, color, size, unitMinor: product.sale_price ?? product.price };
    });

    const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitMinor, 0);
    const { offer, discount } = quoteCoupon(coupon, subtotal, customerId);
    if (offer) db.prepare("UPDATE coupons SET used_count = used_count + 1 WHERE code = ?").run(coupon);
    const discounted = subtotal - discount;
    const deliveryPrice = address?.district === "Dhaka" ? delivery.priceDhaka : delivery.priceOutside;
    const qualifiesForFreeShipping = settings.freeShippingThreshold !== null && discounted >= Math.round(settings.freeShippingThreshold * 100);
    const deliveryCharge = qualifiesForFreeShipping ? 0 : Math.round(deliveryPrice * 100);
    const shipping = offer?.type === "free-shipping" ? deliveryCharge - Math.min(deliveryCharge, offer.max_discount ?? deliveryCharge) : deliveryCharge;
    const tax = Math.round(discounted * 8 / 100);
    const beforePoints = discounted + shipping + tax;
    requireInput(points === 0 || (customerId && Number.isSafeInteger(points) && points >= 100 &&
      points <= loyaltyBalance(customerId) && points <= Math.floor((beforePoints - 1) / 100)), "Invalid points redemption.");
    const total = beforePoints - points * 100;
    requireInput(total > 0, "Order total must be positive.");

    const reserve = db.prepare("UPDATE inventory SET stock = stock - ? WHERE product_id = ? AND stock >= ?");
    for (const line of lines){
      requireInput(reserve.run(line.qty, line.productId, line.qty).changes === 1, "Insufficient stock.", 409);
    }
    const details = { customer: buyer, shippingAddress: address, deliveryMethod, couponCode: coupon, notes: orderNotes, items: lines, subtotal, discount, shipping, tax, pointsRedeemed: points };
    db.prepare("INSERT INTO orders (id,status_token_hash,total_minor,payment_method,details,created_at,client_ip) VALUES (?,?,?,?,?,?,?)")
      .run(id, hash(statusToken), total, payment, JSON.stringify(details), Date.now(), meta.ip ? String(meta.ip).slice(0, 64) : null);
    if (isWallet){
      const recorded = db.prepare("INSERT OR IGNORE INTO wallet_payments(order_id,provider,reference,recipient,status,sender) VALUES (?,?,?,?,'pending',?)")
        .run(id, payment, reference, recipient, sender);
      requireInput(recorded.changes === 1, "Wallet transaction ID is already in use.", 409);
    }
    saveOrderLines(id, lines);
    if (coupon) db.prepare("INSERT INTO coupon_redemptions VALUES (?,?)").run(id, coupon);
    if (customerId){
      db.prepare("INSERT INTO customer_orders VALUES (?,?)").run(id, customerId);
      addLoyalty(id, customerId, "spent", -points);
    }
    return { subtotal, discount, shipping, tax, pointsDiscount: points * 100, total };
  });
  const prices = Object.fromEntries(Object.entries(breakdown).map(([key, minor]) => [key, minor / 100]));
  return { ok: true, orderId: id, ...prices, token: statusToken, paymentStatus: isWallet ? "pending-verification" : "unpaid" };
}

module.exports = { blockKey, isBlocked, atomic, requireInput, field, email, token, hash, createOrder, previewCoupon, expireOnlineOrders, restockOrder, onlineExpiryMs, readProducts, loyaltyBalance, addLoyalty, releaseOrderBenefits, awardDelivery };
