const assert = require("node:assert/strict");
const { randomBytes, argon2Sync } = require("node:crypto");
const test = require("node:test");

process.env.DATABASE_PATH = ":memory:";
process.env.SSLCOMMERZ_STORE_ID = "fixture";
process.env.SSLCOMMERZ_STORE_PASSWD = "fixture";
process.env.SSLCOMMERZ_IS_LIVE = "false";
process.env.ADMIN_EMAIL = "owner@example.test";
process.env.SESSION_SECRET = randomBytes(32).toString("hex");

const password = randomBytes(24).toString("hex");
const nonce = randomBytes(16);
const tag = argon2Sync("argon2id", {
  message: Buffer.from(password), nonce, parallelism: 1, tagLength: 32, memory: 19456, passes: 2,
});
process.env.ADMIN_PASSWORD_HASH = "argon2id:" + nonce.toString("hex") + ":" + tag.toString("hex");

process.env.RESET_EMAIL_WEBHOOK_URL = "https://mail.example.test/reset";
process.env.RESET_EMAIL_WEBHOOK_SECRET = randomBytes(32).toString("hex");
const { db, getTransaction } = require("./db");
const { createOrder, expireOnlineOrders, readProducts, loyaltyBalance } = require("./store");
const mailUrl = process.env.RESET_EMAIL_WEBHOOK_URL;
global.fetch = async url => {
  if (url === mailUrl) return new Response(null, { status: 202 });
  throw new Error("Unexpected external fetch");
};
const { customerRoutes, meRoutes } = require("./routes/customer");
const payment = require("./routes/payment");
const admin = require("./routes/admin");

const checkout = {
  items: [{ productId: 1, qty: 1 }],
  customer: { name: "Test buyer", email: "buyer@example.test", phone: "01700000000" },
  shippingAddress: { division: "Dhaka", district: "Dhaka", upazila: "Test", area: "Test", street: "Test", postal: "1200" },
  deliveryMethod: "standard",
  paymentMethod: "online",
};

async function invoke(router, route, method, body, params = {}, session){
  const layer = router.stack.find(entry => entry.route?.path === route && entry.route.methods[method]);
  const res = {
    statusCode: 200,
    status(code){ this.statusCode = code; return this; },
    sendStatus(code){ return this.status(code); },
    json(data){ this.data = data; return this; },
    redirect(code){ return this.status(code); },
    cookie(name, value, options){ this.session = { name, value, options }; return this; },
  };
  const origin = "https://store.example.test";
  const req = { body, params, query: {}, app: { locals: { siteOrigin: origin } }, get: name => name === "origin" ? origin : name === "cookie" ? session : undefined };
  for (const { handle } of layer.route.stack){
    let forwarded = false;
    await handle(req, res, error => {
      if (error) throw error;
      forwarded = true;
    });
    if (!forwarded) break;
  }
  return res;
}

test("server-owned totals and atomic inventory reservations", () => {
  const before = db.prepare("SELECT stock FROM inventory WHERE product_id = 1").get().stock;
  const order = createOrder({ ...checkout, total: 1, totals: { total: 1 } });
  assert.equal(order.total, 22453.2);
  assert.equal(db.prepare("SELECT quantity FROM order_items WHERE order_id = ?").get(order.orderId).quantity, 1);
  assert.throws(() => createOrder({
    ...checkout, items: [{ productId: 1, qty: before - 1 }, { productId: 1, qty: 1 }],
  }), { status: 409 });
  assert.equal(db.prepare("SELECT stock FROM inventory WHERE product_id = 1").get().stock, before - 1);
});

test("only the verified payment settles its order once", async context => {
  const order = createOrder(checkout);
  let gatewayRequest;
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  let available = false;
  global.fetch = async (url, options) => {
    if (url === mailUrl) return originalFetch(url);
    if (url.includes("/gwprocess/")){
      gatewayRequest = options.body;
      return Response.json({ status: "SUCCESS", GatewayPageURL: "https://sandbox.sslcommerz.com/pay" });
    }
    if (!available) throw new Error("Gateway unavailable");
    return Response.json({
      status: "VALID", tran_id: gatewayRequest.get("tran_id"),
      amount: gatewayRequest.get("total_amount"), currency: "BDT",
    });
  };

  assert.equal((await invoke(payment, "/init", "post", { orderId: order.orderId, amount: 1 })).statusCode, 200);
  assert.equal(Number(gatewayRequest.get("total_amount")), order.total);
  const tranId = gatewayRequest.get("tran_id");
  const callback = { tran_id: tranId, val_id: "fixture-validation" };
  assert.equal((await invoke(payment, "/success", "post", { tran_id: tranId })).statusCode, 400);
  assert.equal(getTransaction(tranId).status, "pending");
  assert.equal((await invoke(payment, "/ipn", "post", callback)).statusCode, 502);
  assert.equal(getTransaction(tranId).status, "pending");

  available = true;
  assert.equal((await invoke(payment, "/ipn", "post", callback)).statusCode, 200);
  assert.equal((await invoke(payment, "/ipn", "post", callback)).statusCode, 409);
  assert.equal((await invoke(payment, "/success", "post", callback)).statusCode, 302);
  assert.equal((await invoke(payment, "/fail", "post", callback)).statusCode, 302);
  assert.equal(getTransaction(tranId).status, "success");
  assert.equal(db.prepare("SELECT payment_status FROM orders WHERE id = ?").get(order.orderId).payment_status, "paid");
});

test("argon2id admin login issues a secure session and cancellation restores stock once", async () => {
  const login = await invoke(admin, "/login", "post", { email: process.env.ADMIN_EMAIL, password });
  assert.deepEqual(login.session.options, {
    httpOnly: true, secure: true, sameSite: "strict", path: "/api/admin", maxAge: 28800000,
  });
  const stock = () => db.prepare("SELECT stock FROM inventory WHERE product_id = 1").get().stock;
  const before = stock();
  const order = createOrder({ ...checkout, paymentMethod: "cod" });
  assert.equal(stock(), before - 1);
  for (let call = 0; call < 2; call++){
    await invoke(admin, "/orders/:id/status", "patch", { status: "cancelled" }, { id: order.orderId });
    assert.equal(stock(), before);
  }
});

test("failed gateway initialization releases its binding and expiry restores stock once", async context => {
  const count = () => readProducts().find(item => item.id === 1).stock;
  const before = count();
  const order = createOrder(checkout);
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  global.fetch = async () => { throw new Error("Gateway unavailable"); };
  const start = () => invoke(payment, "/init", "post", { orderId: order.orderId });
  assert.equal((await start()).statusCode, 502);
  const binding = () => db.prepare("SELECT tran_id FROM order_payments WHERE order_id = ?").get(order.orderId);
  assert.equal(binding(), undefined);
  global.fetch = async () => Response.json({ status: "SUCCESS", GatewayPageURL: "https://sandbox.sslcommerz.com/pay" });
  assert.equal((await start()).statusCode, 200);
  const old = binding().tran_id;
  assert.equal((await start()).statusCode, 200);
  assert.notEqual(binding().tran_id, old);
  await invoke(payment, "/cancel", "post", { tran_id: binding().tran_id });
  assert.equal(binding(), undefined);
  assert.equal((await start()).statusCode, 200);
  const late = binding().tran_id;
  db.prepare("UPDATE orders SET created_at = ? WHERE id = ?").run(Date.now() - 31 * 60000, order.orderId);
  assert.equal(expireOnlineOrders(), 1);
  assert.equal(expireOnlineOrders(), 0);
  assert.equal(binding(), undefined);
  assert.equal(count(), before);
  global.fetch = async url => url === mailUrl ? originalFetch(url) : Response.json({ status: "VALID", tran_id: late, amount: order.total.toFixed(2), currency: "BDT" });
  assert.equal((await invoke(payment, "/ipn", "post", { tran_id: late, val_id: "late-test" })).statusCode, 200);
  assert.equal(db.prepare("SELECT reason FROM payment_reconciliation WHERE tran_id = ?").get(late).reason, "cancelled_order");
  assert.equal(db.prepare("SELECT status FROM orders WHERE id = ?").get(order.orderId).status, "cancelled");
  assert.equal(count(), before);
});

test("admin product changes govern checkout and coupon usage counts only committed orders", async () => {
  const seeded = readProducts();
  assert.ok(require("./products.json").length === 40 && seeded.length >= 40);
  const added = await invoke(admin, "/products", "post", { name: "Fixture coat", price: 1500, salePrice: 1200, stock: 2, sizes: ["M"] });
  const id = added.data.productId;
  await invoke(admin, "/products/:id", "patch", { price: 1400 }, { id: String(id) });
  await invoke(admin, "/coupons", "post", { code: "TEST-ROUND2", type: "fixed", value: 100, usageLimit: 1 });
  const body = { ...checkout, couponCode: "TEST-ROUND2", items: [{ productId: id, qty: 3, size: "M" }] };
  assert.throws(() => createOrder(body), { status: 409 });
  const order = createOrder({ ...body, items: [{ productId: id, qty: 1, size: "M" }] });
  assert.equal(order.total, 1248);
  assert.throws(() => createOrder({ ...body, items: [{ productId: id, qty: 1, size: "M" }] }), { status: 400 });
  await invoke(admin, "/coupons/:code", "patch", { enabled: false }, { code: "TEST-ROUND2" });
  assert.equal(db.prepare("SELECT enabled FROM coupons WHERE code = 'TEST-ROUND2'").get().enabled, 0);
});

test("account checkout links orders, COD delivery settles once, and reset revokes sessions", async context => {
  const address = "fixture-customer@example.test";
  const firstPassword = randomBytes(24).toString("hex");
  const newPassword = randomBytes(24).toString("hex");
  const signup = await invoke(customerRoutes, "/signup", "post", { name: "Fixture customer", email: address, password: firstPassword });
  assert.equal(signup.statusCode, 201);
  const { id } = signup.data.customer;
  const session = "alt_customer=" + signup.session.value;
  const order = createOrder({ ...checkout, paymentMethod: "cod" }, id);
  assert.deepEqual((await invoke(meRoutes, "/me/orders", "get", null, {}, session)).data.orders.map(row => row.orderId), [order.orderId]);
  for (const status of ["confirmed", "packed", "shipped", "out-for-delivery", "delivered"]){
    await invoke(admin, "/orders/:id/status", "patch", { status }, { id: order.orderId });
  }
  assert.equal(db.prepare("SELECT payment_status FROM orders WHERE id = ?").get(order.orderId).payment_status, "paid");
  assert.equal(loyaltyBalance(id), Math.floor(order.total / 100));
  const redeemed = createOrder({ ...checkout, paymentMethod: "cod", points: 100 }, id);
  assert.equal(redeemed.pointsDiscount, 100);
  assert.equal(redeemed.total, order.total - 100);
  await invoke(admin, "/orders/:id/status", "patch", { status: "cancelled" }, { id: redeemed.orderId });
  assert.equal(loyaltyBalance(id), Math.floor(order.total / 100));
  await invoke(meRoutes, "/me/orders/:orderId/return", "post", { reason: "Fixture return" }, { orderId: order.orderId }, session);
  await invoke(admin, "/returns/:orderId", "patch", { status: "approved" }, { orderId: order.orderId });
  await invoke(admin, "/orders/:id/status", "patch", { status: "returned" }, { id: order.orderId });
  await invoke(admin, "/orders/:id/refund", "post", { reference: "fixture-refund" }, { id: order.orderId });
  assert.equal(db.prepare("SELECT payment_status FROM orders WHERE id = ?").get(order.orderId).payment_status, "refunded");
  assert.equal(loyaltyBalance(id), 0);
  const secondOrder = createOrder({ ...checkout, paymentMethod: "cod" }, id);
  for (const status of ["confirmed", "packed", "shipped", "out-for-delivery", "delivered"]){
    await invoke(admin, "/orders/:id/status", "patch", { status }, { id: secondOrder.orderId });
  }
  db.prepare("UPDATE delivery_receipts SET delivered_at = ? WHERE order_id = ?").run(Date.now() - 15 * 86400000, secondOrder.orderId);
  const claim = () => invoke(meRoutes, "/me/scratch-cards/:orderId/claim", "post", {}, { orderId: secondOrder.orderId }, session);
  const prize = (await claim()).data.result;
  assert.deepEqual((await claim()).data.result, prize);

  let mail;
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  global.fetch = async (url, request) => {
    assert.equal(url, process.env.RESET_EMAIL_WEBHOOK_URL);
    mail = JSON.parse(request.body);
    return new Response(null, { status: 202 });
  };
  assert.equal((await invoke(customerRoutes, "/password-reset", "post", { email: address })).statusCode, 202);
  assert.equal(mail.to, address);
  const resetToken = new URLSearchParams(new URL(mail.resetUrl).hash.slice(1)).get("reset_token");
  await invoke(customerRoutes, "/password-reset/confirm", "post", { token: resetToken, password: newPassword });
  await assert.rejects(invoke(meRoutes, "/me/orders", "get", null, {}, session), { status: 401 });
  await assert.rejects(invoke(customerRoutes, "/password-reset/confirm", "post", { token: resetToken, password: newPassword }), { status: 400 });
  assert.equal((await invoke(customerRoutes, "/login", "post", { email: address, password: newPassword })).statusCode, 200);
});

test("checkout uses administered rates, offers address-free pickup and verifies wallet receipts", async () => {
  const checkoutSettings = require("./checkout-settings").checkoutSettings;
  const methods = checkoutSettings().deliveryMethods.map(method =>
    method.id === "standard" ? { ...method, priceDhaka: 91 } : method);
  await invoke(admin, "/checkout/settings", "patch", { deliveryMethods: methods,
    freeShippingThreshold: null, walletNumbers: { bkash: "01700000000" } });

  const courier = createOrder({ ...checkout, paymentMethod: "cod" });
  assert.deepEqual(
    { subtotal: courier.subtotal, discount: courier.discount, shipping: courier.shipping, tax: courier.tax, total: courier.total },
    { subtotal: 20790, discount: 0, shipping: 91, tax: 1663.2, total: 22544.2 },
  );

  const wallet = { ...checkout, deliveryMethod: "pickup", shippingAddress: null,
    paymentMethod: "bkash", walletTransactionId: "FixtureReceipt01" };
  const order = createOrder(wallet);
  assert.equal(order.shipping, 0);
  assert.equal(order.paymentStatus, "pending-verification");
  const store = require("./routes/store");
  const list = await invoke(store, "/checkout/settings", "get");
  assert.equal(list.data.settings.walletNumbers.bkash, "01700000000");
  assert.throws(() => createOrder(wallet), { status: 409 });
  const id = { id: order.orderId };
  await assert.rejects(invoke(admin, "/orders/:id/status", "patch", { status: "confirmed" }, id), { status: 409 });
  const review = (status, amount) => invoke(admin, "/orders/:id/wallet-payment", "patch", { status, amount }, id);
  await assert.rejects(review("verified", 1), { status: 409 });
  assert.equal((await review("verified", order.total)).data.paymentStatus, "paid");
  assert.equal((await review("verified", order.total)).data.status, "confirmed");
  assert.throws(() => createOrder(wallet), { status: 409 });

  const stock = () => readProducts().find(product => product.id === 1).stock;
  const before = stock();
  const failed = createOrder({ ...wallet, walletTransactionId: "FixtureReceipt02" });
  assert.equal(stock(), before - 1);
  for (let i = 0; i < 2; i++){
    const result = await invoke(admin, "/orders/:id/wallet-payment", "patch", { status: "rejected" }, { id: failed.orderId });
    assert.equal(result.data.status, "cancelled");
    assert.equal(stock(), before);
  }
});

test("admin reporting exposes safe customer fields, 30 daily buckets and ticket status", async () => {
  const store = require("./routes/store");
  const created = await invoke(store, "/contact", "post",
    { name: "Fixture", email: "fixture@example.test", subject: "Delivery", message: "Test message" });
  const id = created.data.ticketId;
  const getTicket = async () => (await invoke(admin, "/tickets", "get")).data.tickets.find(ticket => ticket.id === id);
  assert.equal((await getTicket()).status, "open");
  await invoke(admin, "/tickets/:id", "patch", { status: "closed" }, { id });
  assert.equal((await getTicket()).status, "closed");
  await assert.rejects(invoke(admin, "/tickets/:id", "patch", { status: "invalid" }, { id }), { status: 400 });

  const customers = (await invoke(admin, "/customers", "get")).data.customers;
  const customer = customers.find(item => item.email === "fixture-customer@example.test");
  assert.deepEqual(Object.keys(customer).sort(), ["email", "id", "name", "orderCount", "totalSpent"]);
  assert.ok(customer.orderCount >= 2);
  const stats = (await invoke(admin, "/stats", "get")).data;
  assert.equal(stats.daily.length, 30);
  assert.ok(stats.daily.at(-1).orders > 0);
  assert.ok(stats.daily.at(-1).revenue > 0);
  assert.ok(stats.lowStock.every(product => product.stock <= 5));
  assert.ok(stats.pendingPaymentCount >= 0);
});

test("order emails report committed changes and webhook failure does not break checkout", async context => {
  const store = require("./routes/store");
  const messages = [];
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  let fail = false;
  global.fetch = async (url, options) => {
    assert.equal(url, mailUrl);
    messages.push(JSON.parse(options.body));
    return new Response(null, { status: fail ? 503 : 202 });
  };
  const request = { ...checkout, paymentMethod: "cod" };
  const order = await invoke(store, "/orders", "post", request);
  const orderId = order.data.orderId;
  assert.deepEqual(messages[0], {
    type: "order.created", to: checkout.customer.email, orderId, status: "pending",
    paymentStatus: "unpaid", total: order.data.total, currency: "BDT",
  });
  await invoke(admin, "/orders/:id/status", "patch", { status: "confirmed" }, { id: orderId });
  await invoke(admin, "/orders/:id/status", "patch", { status: "confirmed" }, { id: orderId });
  assert.equal(messages.length, 2);
  assert.equal(messages[1].type, "order.status_changed");
  assert.equal(messages[1].status, "confirmed");
  fail = true;
  const failedMail = await invoke(store, "/orders", "post", request);
  assert.equal(failedMail.statusCode, 201);
  assert.equal(db.prepare("SELECT status FROM orders WHERE id = ?").get(failedMail.data.orderId).status, "pending");
});

test("health reads SQLite and online backup copies committed WAL data", async () => {
  const app = require("./server");
  const health = await invoke(app._router || app.router, "/api/health", "get");
  assert.deepEqual(health.data, { ok: true, database: "up" });
  const { DatabaseSync } = require("node:sqlite");
  const { backupDatabase } = require("./backup");
  const fs = require("node:fs/promises");
  const os = require("node:os");
  const path = require("node:path");
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "alt-backup-test-"));
  const sourcePath = path.join(folder, "source.sqlite");
  const source = new DatabaseSync(sourcePath);
  let destination;
  try {
    source.exec("PRAGMA journal_mode = WAL; CREATE TABLE checks (value INTEGER); INSERT INTO checks VALUES (42)");
    destination = await backupDatabase(sourcePath, folder);
    const copy = new DatabaseSync(destination, { readOnly: true });
    try { assert.equal(copy.prepare("SELECT value FROM checks").get().value, 42); }
    finally { copy.close(); }
  } finally {
    source.close();
    if (destination){
      const parent = path.dirname(destination);
      for (const filename of await fs.readdir(parent)) await fs.unlink(path.join(parent, filename));
      await fs.rmdir(parent);
    }
    for (const filename of await fs.readdir(folder)) await fs.unlink(path.join(folder, filename));
    await fs.rmdir(folder);
  }
});

test("coupon preview applies checkout rules without consuming a redemption", async () => {
  const store = require("./routes/store");
  const preview = (code, subtotal, cookie) => invoke(store, "/coupons/preview", "post", { code, subtotal }, {}, cookie);
  const signup = await invoke(customerRoutes, "/signup", "post", {
    name: "Coupon customer", email: "coupon@example.test", password: randomBytes(24).toString("hex"),
  });
  const customerId = signup.data.customer.id;
  const cookie = "alt_customer=" + signup.session.value;
  await invoke(admin, "/coupons", "post", {
    code: "PRIVATE-PREVIEW", type: "percentage", value: 10, minPurchase: 1000,
    maxDiscount: 500, usageLimit: 1, customerId,
  });
  await assert.rejects(preview("PRIVATE-PREVIEW", 20790), { status: 400 });
  await assert.rejects(preview("PRIVATE-PREVIEW", 999.99, cookie), { status: 400 });
  await assert.rejects(preview("PRIVATE-PREVIEW", 1000.001, cookie), { status: 400 });
  const expected = { ok: true, type: "percentage", discountBDT: 500, freeShipping: false };
  assert.deepEqual((await preview("private-preview", 20790, cookie)).data, expected);
  assert.deepEqual((await preview("PRIVATE-PREVIEW", 20790, cookie)).data, expected);
  const order = createOrder({ ...checkout, paymentMethod: "cod", couponCode: "PRIVATE-PREVIEW" }, customerId);
  assert.equal(order.discount, expected.discountBDT);
  await assert.rejects(preview("PRIVATE-PREVIEW", 20790, cookie), { status: 400 });

  await invoke(admin, "/coupons", "post", {
    code: "SHIPPING-PREVIEW", type: "free-shipping", maxDiscount: 50,
  });
  assert.deepEqual((await preview("SHIPPING-PREVIEW", 1000)).data, {
    ok: true, type: "free-shipping", discountBDT: 0, freeShipping: true, maxShippingDiscountBDT: 50,
  });
});

test("catalog serves the full generated shape, validates media and protects rating fields", async () => {
  const store = require("./routes/store");
  const products = (await invoke(store, "/products", "get")).data.products;
  const seed = require("./products.json");
  const keys = Object.keys(seed[0]).sort();
  assert.equal(seed.length, 40);
  for (const item of seed){
    const product = products.find(row => row.id === item.id);
    assert.deepEqual(Object.keys(product).sort(), keys);
    assert.equal(product.img, item.img);
    assert.deepEqual(product.gallery, item.gallery);
  }
  await assert.rejects(invoke(admin, "/products/:id", "patch", { img: "http://example.test/image.jpg" }, { id: "1" }), { status: 400 });
  await invoke(admin, "/products/:id", "patch", {
    brand: "Test brand", desc: "Updated product description", tags: ["test-category"],
    specs: { Material: "Steel" }, badge: null, rating: 5, reviews: 900,
  }, { id: "1" });
  const edited = readProducts().find(item => item.id === 1);
  assert.equal(edited.brand, "Test brand");
  assert.deepEqual(edited.specs, { Material: "Steel" });
  assert.equal(edited.rating, seed[0].rating);
  assert.equal(edited.reviews, seed[0].reviews);
});

async function testCustomer(email){
  const account = await invoke(customerRoutes, "/signup", "post", {
    name: "Fixture Buyer", email, password: randomBytes(24).toString("hex"),
  });
  return { id: account.data.customer.id, cookie: "alt_customer=" + account.session.value };
}

test("delivered purchases earn one review, moderation controls counts and votes are unique", async () => {
  const { reviews, adminReviews } = require("./routes/reviews");
  const buyer = await testCustomer("reviewer@example.test");
  const input = { productId: 1, rating: 4, text: "Fixture review", photos: ["https://example.test/review.jpg"] };
  const submit = () => invoke(reviews, "/me/reviews", "post", input, {}, buyer.cookie);
  await assert.rejects(submit(), { status: 403 });
  const order = createOrder({ ...checkout, paymentMethod: "cod" }, buyer.id);
  for (const status of ["confirmed", "packed", "shipped", "out-for-delivery", "delivered"]){
    await invoke(admin, "/orders/:id/status", "patch", { status }, { id: order.orderId });
  }
  const reviewId = (await submit()).data.reviewId;
  await assert.rejects(submit(), { status: 409 });
  const publicList = async () => (await invoke(reviews, "/products/:id/reviews", "get", null, { id: "1" })).data.reviews;
  assert.deepEqual(await publicList(), []);
  await invoke(adminReviews, "/reviews/:id", "patch", { status: "approved", pinned: true, reply: "Thank you" }, { id: reviewId });
  assert.equal((await publicList())[0].author, "Fixture B.");
  assert.deepEqual({ ...(await invoke(reviews, "/products/:id/reviews", "get", null, { id: "1" })).data.summary }, { average: 4, count: 1 });
  assert.equal(readProducts()[0].rating, 4);
  assert.equal(readProducts()[0].reviews, 1);
  const vote = cookie => invoke(reviews, "/reviews/:id/helpful", "post", {}, { id: reviewId }, cookie);
  assert.equal((await vote(buyer.cookie)).data.counted, true);
  assert.equal((await vote(buyer.cookie)).data.counted, false);
  assert.equal((await vote()).data.counted, true);
  assert.equal((await vote()).data.counted, false);
  assert.equal((await publicList())[0].helpful, 2);
  await invoke(adminReviews, "/reviews/:id", "patch", { status: "rejected" }, { id: reviewId });
  assert.deepEqual(await publicList(), []);
  assert.equal(readProducts()[0].reviews, require("./products.json")[0].reviews);
});

test("address, ticket and custom request data are isolated by customer", async () => {
  const store = require("./routes/store");
  const { customerData, adminRequests } = require("./routes/customer-data");
  const owner = await testCustomer("address-owner@example.test");
  const other = await testCustomer("address-other@example.test");
  const input = { name: "Recipient", street: "Test street", division: "Dhaka", district: "Dhaka" };
  const save = () => invoke(customerData, "/me/addresses", "post", input, {}, owner.cookie);
  const id = (await save()).data.address.id;
  for (let i = 1; i < 10; i++) await save();
  await assert.rejects(save(), { status: 409 });
  await assert.rejects(invoke(customerData, "/me/addresses/:id", "patch", { label: "Other" }, { id }, other.cookie), { status: 404 });
  await invoke(customerData, "/me/addresses/:id", "delete", null, { id }, owner.cookie);
  const addresses = (await invoke(customerData, "/me/addresses", "get", null, {}, owner.cookie)).data.addresses;
  assert.equal(addresses.length, 9);
  assert.equal(addresses.filter(address => address.isDefault).length, 1);

  const contact = { name: "Fixture", email: "address-owner@example.test", subject: "Test", message: "Test ticket" };
  await invoke(store, "/contact", "post", contact, {}, owner.cookie);
  await invoke(store, "/contact", "post", contact);
  const tickets = cookie => invoke(customerData, "/me/tickets", "get", null, {}, cookie);
  assert.equal((await tickets(owner.cookie)).data.tickets.length, 1);
  assert.equal((await tickets(other.cookie)).data.tickets.length, 0);

  const { requestId } = (await invoke(customerData, "/custom-requests", "post", {
    productName: "Fixture", phone: "01700000000", description: "Find a test product", budget: "500 - 1000", urgency: "High",
  }, {}, owner.cookie)).data;
  await invoke(adminRequests, "/custom-requests/:id", "patch", { status: "quoted", quotation: { amount: 850, notes: "Test" } }, { id: requestId });
  const requests = cookie => invoke(customerData, "/me/custom-requests", "get", null, {}, cookie);
  assert.equal((await requests(owner.cookie)).data.requests[0].quotation.amount, 850);
  assert.equal((await requests(other.cookie)).data.requests.length, 0);
  const respond = cookie => invoke(customerData, "/me/custom-requests/:id/respond", "post", { accept: true }, { id: requestId }, cookie);
  await assert.rejects(respond(other.cookie), { status: 409 });
  assert.equal((await respond(owner.cookie)).data.status, "accepted");
  await assert.rejects(respond(owner.cookie), { status: 409 });
});

test("all catalog seed fields match the storefront source", () => {
  const source = require("node:fs").readFileSync(require.resolve("../products-data.js"), "utf8");
  const end = source.indexOf("const CATEGORIES =");
  assert.ok(end > 0);
  const products = JSON.parse(require("node:vm").runInNewContext(source.slice(0, end) + "\nJSON.stringify(PRODUCTS)", {}, { timeout: 1000 }));
  const expected = products.map(product => ({ sizes: [], salePrice: null, badge: null, ...product }));
  assert.deepEqual(require("./products.json"), expected);
});

test("admin lockout rejects valid credentials until the lock expires", async () => {
  const login = candidate => invoke(admin, "/login", "post", { email: process.env.ADMIN_EMAIL, password: candidate });
  for (let i = 0; i < 5; i++) assert.equal((await login("incorrect fixture")).statusCode, 401);
  assert.equal((await login(password)).statusCode, 429);
  db.prepare("UPDATE admin_lockouts SET expires_at = 0 WHERE email = ?").run(process.env.ADMIN_EMAIL);
  assert.equal((await login(password)).statusCode, 200);
});

test("editable page content: public read, validated admin writes, photos must be https", async () => {
  const { publicContent, adminContent } = require("./routes/site-content");
  assert.deepEqual((await invoke(publicContent, "/site-content", "get", undefined)).data, { ok: true, content: {} });
  const ok = await invoke(adminContent, "/site-content", "patch", { changes: { "about.hero": "A new headline", "about.img-1": "https://images.example.test/a.jpg" } });
  assert.equal(ok.statusCode, 200);
  const read = (await invoke(publicContent, "/site-content", "get", undefined)).data.content;
  assert.equal(read["about.hero"], "A new headline");
  assert.equal(read["about.img-1"], "https://images.example.test/a.jpg");
  // a photo key must be an https URL; keys must be well formed; empty value removes the override
  await assert.rejects(() => invoke(adminContent, "/site-content", "patch", { changes: { "about.img-2": "javascript:alert(1)" } }));
  await assert.rejects(() => invoke(adminContent, "/site-content", "patch", { changes: { "Bad Key!": "x" } }));
  await assert.rejects(() => invoke(adminContent, "/site-content", "patch", { changes: { "a.b": "x".repeat(4001) } }));
  await invoke(adminContent, "/site-content", "patch", { changes: { "about.hero": "" } });
  assert.equal((await invoke(publicContent, "/site-content", "get", undefined)).data.content["about.hero"], undefined);
});
