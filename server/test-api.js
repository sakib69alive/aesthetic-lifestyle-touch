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

const { db, getTransaction } = require("./db");
const { createOrder, expireOnlineOrders, readProducts, loyaltyBalance } = require("./store");
process.env.RESET_EMAIL_WEBHOOK_URL = "https://mail.example.test/reset";
process.env.RESET_EMAIL_WEBHOOK_SECRET = randomBytes(32).toString("hex");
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
  global.fetch = async () => Response.json({ status: "VALID", tran_id: late, amount: order.total.toFixed(2), currency: "BDT" });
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
