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
const { createOrder } = require("./store");
const payment = require("./routes/payment");
const admin = require("./routes/admin");

const checkout = {
  items: [{ productId: 1, qty: 1 }],
  customer: { name: "Test buyer", email: "buyer@example.test", phone: "01700000000" },
  shippingAddress: { division: "Dhaka", district: "Dhaka", upazila: "Test", area: "Test", street: "Test", postal: "1200" },
  deliveryMethod: "standard",
  paymentMethod: "online",
};

async function invoke(router, route, method, body, params = {}){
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
  const req = { body, params, app: { locals: { siteOrigin: origin } }, get: name => name === "origin" ? origin : undefined };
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
