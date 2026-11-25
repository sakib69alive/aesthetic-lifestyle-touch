/* ================================================================
   ORDER SERVICE
   The one place checkout.html, dashboard.html, and admin.js create,
   read, and update orders. Everything writes to the same
   alt_orders_v1 key (per-user store: { [userId]: Order[] }, "guest"
   for anyone not signed in) so there is exactly one order dataset in
   the whole project — no separate admin/customer copies to drift.

   Sections below: Order Service, Inventory Service, Invoice Service,
   Notification Service, Validation Service.
   ================================================================ */

const ORDERS_KEY = "alt_orders_v1";
const ORDER_SEQ_KEY = "alt_order_seq_v1";
const ORDER_STATUSES = [
  { slug: "pending",           label: "Pending" },
  { slug: "confirmed",         label: "Confirmed" },
  { slug: "packed",            label: "Packed" },
  { slug: "shipped",           label: "Shipped" },
  { slug: "out-for-delivery",  label: "Out for Delivery" },
  { slug: "delivered",         label: "Delivered" },
  { slug: "cancelled",         label: "Cancelled" },
  { slug: "returned",          label: "Returned" },
  { slug: "refunded",          label: "Refunded" },
];
/* Color per status, shared by dashboard.html's inline-styled .status-dot
   and admin.js's .badge-* classes. */
const ORDER_STATUS_META = {
  pending:            { label: "Pending",           color: "var(--alt-warn)",  badgeClass: "badge-warn" },
  confirmed:          { label: "Confirmed",         color: "var(--alt-black)", badgeClass: "badge-neutral" },
  packed:             { label: "Packed",            color: "var(--alt-black)", badgeClass: "badge-neutral" },
  shipped:            { label: "Shipped",           color: "var(--alt-black)", badgeClass: "badge-neutral" },
  "out-for-delivery": { label: "Out for Delivery",  color: "var(--alt-warn)",  badgeClass: "badge-warn" },
  delivered:          { label: "Delivered",         color: "var(--alt-good)", badgeClass: "badge-good" },
  cancelled:          { label: "Cancelled",         color: "var(--alt-bad)",  badgeClass: "badge-bad" },
  returned:           { label: "Returned",          color: "var(--alt-bad)",  badgeClass: "badge-bad" },
  refunded:           { label: "Refunded",          color: "var(--alt-bad)",  badgeClass: "badge-bad" },
  /* legacy demo-data statuses (pre-Step-18 seeded orders) — kept so old
     seed data still renders sensibly instead of showing "undefined". */
  processing:         { label: "Processing",        color: "var(--alt-warn)", badgeClass: "badge-warn" },
};
function orderStatusMeta(slug){ return ORDER_STATUS_META[slug] || { label: slug || "Unknown", color: "var(--alt-muted)", badgeClass: "badge-neutral" }; }

const TIMELINE_STEPS = ["Order Placed", "Confirmed", "Packed", "Shipped", "Out for Delivery", "Delivered"];
/* Maps a status slug to how far along TIMELINE_STEPS it should mark as done. */
const STATUS_TIMELINE_INDEX = { pending: 0, confirmed: 1, packed: 2, shipped: 3, "out-for-delivery": 4, delivered: 5 };

/* ================================================================
   STORAGE — same on-disk shape admin.js/dashboard.html already used
   ({ [userId]: Order[] }), just under names that won't collide with
   admin.js's generic readUserStore/writeUserStore (still used there
   for tickets etc.) or dashboard.html's own local readUserStore.
   ================================================================ */
function readOrdersRaw(){ try { return JSON.parse(localStorage.getItem(ORDERS_KEY) || "{}"); } catch (e) { return {}; } }
function writeOrdersRaw(store){ localStorage.setItem(ORDERS_KEY, JSON.stringify(store)); }

/* ================================================================
   STORE SETTINGS — read-only mirror of admin.js's Settings view
   (alt_store_settings_v1). admin.js remains the only writer; this
   just lets checkout.html/dashboard.html consume admin-configured
   delivery pricing and manual-wallet numbers without loading the
   whole admin app. Named siteSettings() (not storeSettings()) so it
   can never collide with admin.js's own reader on pages that load both. */
const STORE_SETTINGS_KEY = "alt_store_settings_v1";
const DEFAULT_STORE_SETTINGS = {
  deliveryMethods: [
    { id: "standard", label: "Standard Delivery", eta: "3–5 business days", priceDhaka: 60, priceOutside: 120, etaDays: 5 },
    { id: "express",  label: "Express Delivery",  eta: "1–2 business days", priceDhaka: 120, priceOutside: 200, etaDays: 2 },
  ],
  freeShippingThreshold: 15000,
  walletNumbers: { bkash: "", nagad: "", rocket: "" },
  customRequestAdvancePercent: 25,
  /* Loyalty Points — earn 1 point per loyaltyEarnRateBDT spent (on
     delivery), redeemable at loyaltyPointValueBDT each. Read via
     loyalty.js's loyaltySettings(), never hardcoded. */
  loyaltyEnabled: true,
  loyaltyEarnRateBDT: 100,
  loyaltyPointValueBDT: 1,
  loyaltyMinRedeemPoints: 100,
  /* Return/Exchange eligibility window — read via returnWindowDays() in
     returns.js, matches the promise on the About page's FAQ. */
  returnWindowDays: 14,
};
function siteSettings(){
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORE_SETTINGS_KEY) || "{}"); } catch (e) { saved = {}; }
  return Object.assign({}, DEFAULT_STORE_SETTINGS, saved, {
    walletNumbers: Object.assign({}, DEFAULT_STORE_SETTINGS.walletNumbers, saved.walletNumbers || {}),
  });
}
function getDeliveryMethods(){
  const s = siteSettings();
  return Array.isArray(s.deliveryMethods) && s.deliveryMethods.length ? s.deliveryMethods : DEFAULT_STORE_SETTINGS.deliveryMethods;
}
function getFreeShippingThreshold(){ return Number(siteSettings().freeShippingThreshold) || 0; }
function getWalletNumber(methodId){ return (siteSettings().walletNumbers || {})[methodId] || ""; }

/* ================================================================
   ORDER SERVICE
   ================================================================ */
function allOrders(){
  const store = readOrdersRaw();
  const out = [];
  Object.keys(store).forEach(userId => {
    (store[userId] || []).forEach(o => out.push(Object.assign({ userId }, o)));
  });
  return out.sort((a, b) => b.placedAt - a.placedAt);
}
function ordersForUser(userId){
  return (readOrdersRaw()[userId] || []).slice().sort((a, b) => b.placedAt - a.placedAt);
}
function getOrderById(id){ return allOrders().find(o => o.id === id) || null; }

function saveOrder(order){
  const store = readOrdersRaw();
  const list = store[order.userId] || [];
  const idx = list.findIndex(o => o.id === order.id);
  const clean = Object.assign({}, order); delete clean.userId;
  if (idx > -1) list[idx] = clean; else list.unshift(clean);
  store[order.userId] = list;
  writeOrdersRaw(store);
}

/* Sequential, human-readable, never-repeating: ALT-2026-000124. A plain
   incrementing counter is enough here — this is a single-browser
   prototype, not a multi-writer system, so no locking is needed. */
function nextOrderId(){
  let seq = 0;
  try { seq = parseInt(localStorage.getItem(ORDER_SEQ_KEY) || "0", 10) || 0; } catch (e) { seq = 0; }
  seq += 1;
  localStorage.setItem(ORDER_SEQ_KEY, String(seq));
  return `ALT-${new Date().getFullYear()}-${String(seq).padStart(6, "0")}`;
}

/* Whether the store has ever had a real (non-demo) order — once true,
   every page hides seeded demo orders instead of mixing them in. */
function hasAnyRealOrders(){ return allOrders().some(o => !o.demo); }

/* Prefer the amount frozen on the order at purchase time (real orders);
   fall back to recomputing from current product prices only for legacy
   demo-seeded orders that predate this field. */
function orderAmount(order){
  if (typeof order.total === "number") return order.total;
  return (order.items || []).reduce((sum, it) => {
    const p = (typeof getAllProductsWithOverrides === "function" ? getAllProductsWithOverrides() : PRODUCTS).find(pp => pp.id === it.productId);
    return sum + (p ? (p.salePrice || p.price) * it.qty : 0);
  }, 0);
}
/* Prefer the customer name captured on the order itself (real orders,
   including guests with no account); fall back to the Auth lookup used
   by pre-Step-18 demo orders. */
function customerNameForOrder(order){
  if (order.customer && order.customer.name) return order.customer.name;
  if (typeof Auth === "undefined") return "Guest Customer";
  const u = Auth.users().find(x => x.id === order.userId);
  return u ? `${u.firstName} ${u.lastName}`.trim() : "Guest Customer";
}
function orderSearchText(order){
  const c = order.customer || {};
  const productNames = (order.items || []).map(it => it.name || "").join(" ");
  return [order.id, customerNameForOrder(order), c.email, c.phone, productNames, order.status].filter(Boolean).join(" ").toLowerCase();
}

/* ---------------- creation ---------------- */
/**
 * payload = {
 *   userId, customer:{name,email,phone}, shippingAddress, billingAddress,
 *   billingSameAsShipping, lines (Cart.lines() shape: [{line, product}]),
 *   coupon, totals ({subtotal,discount,shipping,tax,total}),
 *   paymentMethod, paymentStatus, deliveryMethod, deliveryEtaDays, notes
 * }
 */
function createOrder(payload){
  // Orders accepted by the server were already validated there (price, stock, address).
  const validation = payload.serverOrder ? { ok: true } : validateCheckoutPayload(payload);
  if (!validation.ok) return validation;

  const now = Date.now();
  const id = payload.serverOrder ? "ALT-" + payload.serverOrder.orderId.slice(0, 8).toUpperCase() : nextOrderId();
  const items = payload.lines.map(({ line, product }) => ({
    productId: product.id,
    name: product.name,
    img: product.img,
    color: line.color || null,
    size: line.size || null,
    qty: line.qty,
    unitPrice: product.salePrice || product.price,
  }));

  // Amounts the server decided win over the browser's own arithmetic.
  const sb = (key, fallback) => (payload.serverOrder && payload.serverOrder.breakdown && typeof payload.serverOrder.breakdown[key] === "number") ? payload.serverOrder.breakdown[key] : fallback;
  const order = {
    id,
    invoiceNumber: `INV-${id.replace("ALT-", "")}`,
    demo: false,
    userId: payload.userId || "guest",
    placedAt: now,
    customer: payload.customer,
    shippingAddress: payload.shippingAddress,
    billingAddress: payload.billingSameAsShipping ? payload.shippingAddress : (payload.billingAddress || payload.shippingAddress),
    billingSameAsShipping: !!payload.billingSameAsShipping,
    items,
    subtotal: sb("subtotal", payload.totals.subtotal),
    discount: sb("discount", payload.totals.discount),
    couponCode: payload.coupon || null,
    shipping: sb("shipping", payload.totals.shipping),
    tax: sb("tax", payload.totals.tax),
    pointsRedeemed: payload.redeemedPoints || 0,
    pointsDiscount: sb("pointsDiscount", payload.totals.pointsDiscount || 0),
    total: payload.serverOrder ? payload.serverOrder.total : payload.totals.total,
    serverOrderId: payload.serverOrder ? payload.serverOrder.orderId : null,
    paymentMethod: payload.paymentMethod,
    paymentStatus: payload.paymentStatus || "Pending",
    paymentVerification: payload.paymentVerification || null,
    deliveryMethod: payload.deliveryMethod,
    status: "pending",
    timeline: TIMELINE_STEPS.map((label, i) => ({ label, done: i === 0, at: i === 0 ? now : null })),
    trackingNumber: null,
    notes: payload.notes || "",
    eta: now + (payload.deliveryEtaDays || 5) * 86400000,
  };

  decrementStock(items);
  saveOrder(order);
  if (order.couponCode && typeof bumpAdminCouponUsage === "function") bumpAdminCouponUsage(order.couponCode);
  // Points are only ever debited once the order genuinely exists — same
  // "commit only when real" rule the online-payment flow follows, so an
  // abandoned or failed checkout never loses points for nothing.
  if (order.pointsRedeemed > 0 && typeof redeemLoyaltyPoints === "function"){
    redeemLoyaltyPoints(order.userId, order.pointsRedeemed, order.id);
  }
  pushCustomerNotification(order.userId, {
    category: "Order Updates",
    title: "Your order has been placed successfully.",
    body: `Order ${order.id} is confirmed — we'll keep you posted as it moves.`,
    orderId: order.id,
  });

  // One Mystery Reward scratch card per order, issued the moment it's
  // placed (not on delivery — this is the celebratory "you just bought
  // something" moment, separate from the loyalty coins earned later).
  // With a server, scratch cards come from the server (claimable after the return window) — not issued locally.
  if (typeof issueScratchCard === "function" && order.userId !== "guest" && !payload.serverOrder){
    issueScratchCard(order.userId, "order", order.id);
  }

  return { ok: true, order };
}

/* Admin-side status change: appends/updates the timeline and notifies
   the customer. `order` must be the full object (with userId) as
   returned by allOrders()/getOrderById(). */
function advanceOrderStatus(order, newSlug, note){
  const now = Date.now();
  order.status = newSlug;
  if (newSlug === "cancelled" || newSlug === "refunded") order.paymentStatus = "Refunded";
  if (newSlug === "returned") order.paymentStatus = "Refunded";

  const stepIndex = STATUS_TIMELINE_INDEX[newSlug];
  if (stepIndex !== undefined){
    order.timeline = order.timeline || TIMELINE_STEPS.map(label => ({ label, done: false, at: null }));
    order.timeline.forEach((step, i) => {
      if (i <= stepIndex && !step.done){ step.done = true; step.at = now; }
    });
  } else {
    // cancelled / returned / refunded aren't part of the linear happy-path
    // timeline — record them as a note instead of forcing a fake step.
    order.timeline = order.timeline || [];
    order.timeline.push({ label: orderStatusMeta(newSlug).label, done: true, at: now });
  }
  if (note) order.notes = (order.notes ? order.notes + "\n" : "") + note;

  if (newSlug === "cancelled" || newSlug === "returned"){
    restoreStock(order.items);
  }

  saveOrder(order);
  pushCustomerNotification(order.userId, {
    category: "Order Updates",
    title: `Order ${order.id} is now ${orderStatusMeta(newSlug).label}.`,
    body: newSlug === "delivered" ? "Hope you love it." : "Track the latest status from My Orders.",
    orderId: order.id,
  });
  if (newSlug === "delivered"){
    // One invite per distinct product — this is the only place a
    // customer is ever prompted to review, since Product pages only show
    // the review form once this exact check (delivered + this product)
    // is true, per hasPurchasedProduct() in products-data.js.
    const seenProducts = new Set();
    (order.items || []).forEach(item => {
      if (seenProducts.has(item.productId)) return;
      seenProducts.add(item.productId);
      pushCustomerNotification(order.userId, {
        category: "Order Updates",
        title: `How was your ${item.name}?`,
        body: "Now that it's arrived, write a quick review if you'd like — totally optional.",
        orderId: order.id,
        reviewProductId: item.productId,
      });
    });
    if (typeof earnLoyaltyPoints === "function") earnLoyaltyPoints(order.userId, order.id, orderAmount(order));
  }
  return order;
}

/* ================================================================
   MANUAL PAYMENT VERIFICATION
   Wallet orders (bKash/Nagad/Rocket) are placed with paymentStatus
   "Pending Verification" and a
   customer-submitted Transaction ID. The admin independently types in
   the Transaction ID + amount they actually received (from their own
   phone/app) — only if BOTH match does the order get marked Paid and
   auto-confirmed. This two-sided check is what stands in for a real
   gateway callback until one is wired up.
   ================================================================ */
function verifyOrderPayment(order, { adminTxnId, amountReceived }){
  const pv = order.paymentVerification || {};
  const txnMatch = (adminTxnId || "").trim().toLowerCase() === (pv.customerTxnId || "").trim().toLowerCase() && !!(adminTxnId || "").trim();
  const amountMatch = Math.abs((Number(amountReceived) || 0) - orderAmount(order)) < 0.01;
  if (!txnMatch || !amountMatch) return { ok: false, txnMatch, amountMatch };

  order.paymentVerification = Object.assign({}, pv, {
    status: "verified", adminTxnId: adminTxnId.trim(), amountReceived: Number(amountReceived), verifiedAt: Date.now(),
  });
  order.paymentStatus = "Paid";

  if (order.status === "pending") {
    advanceOrderStatus(order, "confirmed", "Payment verified — order confirmed.");
  } else {
    saveOrder(order);
    pushCustomerNotification(order.userId, {
      category: "Order Updates",
      title: `Payment verified for order ${order.id}.`,
      body: "Thanks — your payment has been confirmed.",
      orderId: order.id,
    });
  }
  return { ok: true, order };
}
function rejectOrderPayment(order, note){
  order.paymentVerification = Object.assign({}, order.paymentVerification || {}, {
    status: "rejected", rejectedAt: Date.now(), rejectReason: note || "",
  });
  saveOrder(order);
  pushCustomerNotification(order.userId, {
    category: "Order Updates",
    title: `We couldn't verify payment for order ${order.id}.`,
    body: note || "Please contact support with your transaction details.",
    orderId: order.id,
  });
  return order;
}

/* ================================================================
   INVENTORY SERVICE
   ================================================================ */
function decrementStock(items){
  items.forEach(it => {
    const p = getProduct(it.productId);
    if (!p) return;
    const nextStock = Math.max(0, (p.stock || 0) - it.qty);
    updateProduct(it.productId, { stock: nextStock });
  });
}
function restoreStock(items){
  (items || []).forEach(it => {
    const p = getProduct(it.productId);
    if (!p) return;
    updateProduct(it.productId, { stock: (p.stock || 0) + it.qty });
  });
}
/* Returns a list of { productId, name, requested, available } for any
   line that can't be fulfilled at current stock levels. Empty = OK. */
function checkStockAvailability(lines){
  const problems = [];
  lines.forEach(({ line, product }) => {
    const live = getProduct(product.id);
    const available = live ? live.stock : 0;
    if (line.qty > available) problems.push({ productId: product.id, name: product.name, requested: line.qty, available });
  });
  return problems;
}

/* ================================================================
   INVOICE SERVICE — one shared builder (checkout.html and
   dashboard.html each used to have their own, slightly different and
   slightly buggy, plain-text generator; this replaces both).
   ================================================================ */
/* bdt() now lives in cart.js, loaded on every page that loads this file. */
function buildInvoiceText(order){
  const lines = order.items.map(it => `${it.name}${it.color ? " · " + it.color : ""}${it.size ? " · " + it.size : ""}  x${it.qty}  ${bdt(it.unitPrice * it.qty)}`).join("\n");
  const c = order.customer || {};
  return [
    "AESTHETIC LIFESTYLE TOUCH",
    `Invoice ${order.invoiceNumber || order.id}`,
    `Order ${order.id}`,
    `Date: ${new Date(order.placedAt).toLocaleDateString()}`,
    c.name ? `Customer: ${c.name}` : null,
    c.email ? `Email: ${c.email}` : null,
    c.phone ? `Phone: ${c.phone}` : null,
    "",
    lines,
    "",
    `Subtotal: ${bdt(order.subtotal)}`,
    order.discount ? `Discount${order.couponCode ? " (" + order.couponCode + ")" : ""}: -${bdt(order.discount)}` : null,
    order.pointsDiscount ? `Reward Points (${order.pointsRedeemed} pts): -${bdt(order.pointsDiscount)}` : null,
    `Shipping: ${order.shipping ? bdt(order.shipping) : "Free"}`,
    `Tax: ${bdt(order.tax)}`,
    `Total: ${bdt(orderAmount(order))}`,
    "",
    `Payment: ${order.paymentMethod || "—"} (${order.paymentStatus || "—"})`,
    `Estimated Delivery: ${order.eta ? new Date(order.eta).toLocaleDateString() : "—"}`,
    "",
    "Thank you for your order.",
  ].filter(l => l !== null).join("\n");
}
function downloadInvoice(order){
  const blob = new Blob([buildInvoiceText(order)], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${order.id}-invoice.txt`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ================================================================
   NOTIFICATION SERVICE
   (Admin's own "New Orders" notifications are already synthesized
   live from allOrders() in admin.js — nothing extra needed there.)
   ================================================================ */
function pushCustomerNotification(userId, { category, title, body, orderId, reviewProductId, customRequestId }){
  if (!userId || userId === "guest") return; // no account to notify
  try {
    const store = JSON.parse(localStorage.getItem("alt_notifications_v1") || "{}");
    const list = store[userId] || [];
    list.unshift({ id: "n_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6), category, title, body, orderId: orderId || null, reviewProductId: reviewProductId || null, customRequestId: customRequestId || null, at: Date.now(), read: false });
    store[userId] = list;
    localStorage.setItem("alt_notifications_v1", JSON.stringify(store));
  } catch (e) { /* localStorage unavailable — notification is best-effort */ }
}

/* ================================================================
   VALIDATION SERVICE
   ================================================================ */
/* Fraud shield without a server: the owner's block list lives in this browser. (With a server the same list is kept
   there and enforced there — see server/routes/fraud.js.) Phone numbers are compared by their last 10 digits. */
const LOCAL_BLOCKLIST_KEY = "alt_blocklist_v1";
function localBlocklist(){ try { const l = JSON.parse(localStorage.getItem(LOCAL_BLOCKLIST_KEY) || "[]"); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
function blockValueKey(kind, value){ const v = String(value == null ? "" : value).trim(); return kind === "phone" ? v.replace(/\D/g, "").slice(-10) : v.toLowerCase(); }
function isLocallyBlocked(phone, email){
  const list = localBlocklist(), p = blockValueKey("phone", phone), e = blockValueKey("email", email);
  return list.some(b => (b.kind === "phone" && p && b.value === p) || (b.kind === "email" && e && b.value === e));
}

function validateCheckoutPayload(payload){
  const errors = [];
  const c = payload.customer || {};
  if (isLocallyBlocked(c.phone, c.email)) errors.push("We couldn't place this order. Please contact us if you think this is a mistake.");
  if (!c.name || !c.name.trim()) errors.push("Customer name is required.");
  if (!c.phone || !/^[0-9+\-\s]{7,}$/.test(c.phone.trim())) errors.push("A valid phone number is required.");
  const addr = payload.shippingAddress || {};
  if (!addr.street || !addr.street.trim()) errors.push("Shipping street address is required.");
  if (!addr.division || !addr.district) errors.push("Shipping division/district is required.");
  if (!payload.lines || payload.lines.length === 0) errors.push("Your cart is empty.");
  (payload.lines || []).forEach(({ line }) => { if (!line.qty || line.qty <= 0) errors.push("Every item needs a quantity of at least 1."); });
  const stockProblems = checkStockAvailability(payload.lines || []);
  stockProblems.forEach(p => errors.push(`Only ${p.available} of "${p.name}" left in stock (you have ${p.requested} in cart).`));
  if (payload.paymentVerification && !(payload.paymentVerification.customerTxnId || "").trim()) {
    errors.push("A Transaction ID is required for mobile wallet payments.");
  }
  const t = payload.totals || {};
  if (t.total == null || t.total < 0) errors.push("Order total is invalid.");
  return { ok: errors.length === 0, errors };
}

/* ================================================================
   SERVER STATUS SYNC
   Orders placed through the server keep a status token in this browser
   (alt_order_tokens_v1). Ask the server for the latest status/payment of each
   open order so the customer sees what the store set from the admin panel.
   Resolves true when something changed. Safe to call when the API isn't configured.
   ================================================================ */
const SERVER_STATUS_TO_LABEL = { paid: "Paid", unpaid: null };
async function syncServerOrderStatuses(){
  if (typeof ALT_API === "undefined" || !ALT_API.configured()) return false;
  let tokens = {};
  try { tokens = JSON.parse(localStorage.getItem("alt_order_tokens_v1") || "{}") || {}; } catch (e) { return false; }
  const open = allOrders().filter(o => o.serverOrderId && tokens[o.serverOrderId] && !["delivered", "cancelled", "returned", "refunded"].includes(o.status));
  let changed = false;
  for (const order of open){
    try {
      const res = await ALT_API.get(`/api/orders/${encodeURIComponent(order.serverOrderId)}/status?token=${encodeURIComponent(tokens[order.serverOrderId])}`);
      if (!res.ok) continue;
      const { status, paymentStatus } = res.data;
      if (status && status !== order.status){
        // advanceOrderStatus keeps the timeline, notifications, stock and rewards logic in one place.
        advanceOrderStatus(order, status);
        changed = true;
      }
      if (paymentStatus === "paid" && order.paymentStatus !== "Paid"){
        order.paymentStatus = "Paid";
        saveOrder(order);
        changed = true;
      }
    } catch (e) { /* offline — try next time */ }
  }
  return changed;
}

/* ================================================================
   ACCOUNT SYNC (server mode)
   Signed-in customers read their orders and reward points from the server, so an
   order placed on a phone shows up on the laptop too. The server rows are mirrored
   into the same local records the dashboard already renders.
   ================================================================ */
const PAYMENT_METHOD_LABELS = { cod: "Cash on Delivery", online: "Online Payment", bkash: "bKash (Manual Transfer)", nagad: "Nagad (Manual Transfer)", rocket: "Rocket (Manual Transfer)" };
function serverPaymentLabel(method, status){
  if (status === "paid") return "Paid";
  if (status === "pending-verification") return "Pending Verification";
  return method === "online" ? "Awaiting Online Payment" : method === "cod" ? "Cash on Delivery" : "Pending Verification";
}
/* Marks timeline steps done up to the given status without side effects (no notifications, stock or rewards). */
function applyServerStatus(order, status){
  order.status = status;
  const idx = STATUS_TIMELINE_INDEX[status];
  order.timeline = order.timeline && order.timeline.length ? order.timeline : TIMELINE_STEPS.map((label, i) => ({ label, done: i === 0, at: i === 0 ? order.placedAt : null }));
  if (idx !== undefined){
    order.timeline.forEach((step, i) => { if (i <= idx && !step.done){ step.done = true; step.at = Date.now(); } });
  } else if (!order.timeline.some(t => t.label === orderStatusMeta(status).label)){
    order.timeline.push({ label: orderStatusMeta(status).label, done: true, at: Date.now() });
  }
}

async function syncAccountOrders(){
  if (typeof ALT_API === "undefined" || !ALT_API.configured() || typeof Auth === "undefined") return false;
  const user = Auth.currentUser();
  if (!user) return false;
  let res;
  try { res = await ALT_API.get("/api/me/orders"); } catch (e) { return false; }
  if (!res.ok) return false;
  let changed = false;
  const local = allOrders();
  for (const so of (res.data.orders || [])){
    const paymentStatus = serverPaymentLabel(so.paymentMethod, so.paymentStatus);
    const existing = local.find(o => o.serverOrderId === so.orderId);
    if (existing){
      if (existing.status !== so.status){
        applyServerStatus(existing, so.status);
        if (so.status === "cancelled" || so.status === "returned") existing.paymentStatus = existing.paymentStatus === "Paid" ? "Refunded" : existing.paymentStatus;
        pushCustomerNotification(user.id, { category: "Order Updates", title: `Order ${existing.id} is now ${orderStatusMeta(so.status).label}.`, body: "Track the latest status from My Orders.", orderId: existing.id });
        changed = true;
      }
      if (so.status !== "cancelled" && so.status !== "returned" && existing.paymentStatus !== paymentStatus){ existing.paymentStatus = paymentStatus; changed = true; }
      if (changed) saveOrder(Object.assign({ userId: user.id }, existing));
      continue;
    }
    const id = "ALT-" + so.orderId.slice(0, 8).toUpperCase();
    const money = n => (Number(n) || 0) / 100;
    const order = {
      id, invoiceNumber: "INV-" + id.replace("ALT-", ""), demo: false, userId: user.id, placedAt: so.createdAt,
      customer: so.customer, shippingAddress: so.shippingAddress || {}, billingAddress: so.shippingAddress || {}, billingSameAsShipping: true,
      items: (so.items || []).map(it => {
        const p = typeof getProduct === "function" ? getProduct(it.productId) : null;
        return { productId: it.productId, name: it.name, img: p ? p.img : "", color: it.color || null, size: it.size || null, qty: it.qty, unitPrice: money(it.unitMinor) };
      }),
      subtotal: money(so.subtotal), discount: money(so.discount), couponCode: so.couponCode || null, shipping: money(so.shipping), tax: money(so.tax),
      pointsRedeemed: so.pointsRedeemed || 0, pointsDiscount: so.pointsRedeemed || 0, total: so.total,
      paymentMethod: PAYMENT_METHOD_LABELS[so.paymentMethod] || so.paymentMethod, paymentStatus, paymentVerification: null,
      deliveryMethod: so.deliveryMethod, status: "pending",
      timeline: TIMELINE_STEPS.map((label, i) => ({ label, done: i === 0, at: i === 0 ? so.createdAt : null })),
      trackingNumber: null, notes: so.notes || "", eta: so.createdAt + 5 * 86400000, serverOrderId: so.orderId,
    };
    if (so.status !== "pending") applyServerStatus(order, so.status);
    saveOrder(order);
    changed = true;
  }
  return changed;
}

/* Reward-point balance + history from the server into the local ledger the Rewards view reads. */
async function syncAccountLoyalty(){
  if (typeof ALT_API === "undefined" || !ALT_API.configured() || typeof Auth === "undefined") return false;
  const user = Auth.currentUser();
  if (!user) return false;
  let res;
  try { res = await ALT_API.get("/api/me/loyalty"); } catch (e) { return false; }
  if (!res.ok) return false;
  const store = readLoyaltyRaw();
  const before = JSON.stringify(store[user.id] || null);
  store[user.id] = {
    balance: Number(res.data.points) || 0,
    history: (res.data.history || []).map(h => ({ type: h.points < 0 ? "redeemed" : "earned", points: Math.abs(h.points), orderId: h.orderId || null, at: Date.now() })),
  };
  writeLoyaltyRaw(store);
  return before !== JSON.stringify(store[user.id]);
}
