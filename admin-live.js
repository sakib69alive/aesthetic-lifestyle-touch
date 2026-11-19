/* ================================================================
   ADMIN — LIVE STORE DATA (server API)
   Adds the real, server-backed pieces to the admin panel:
   • sign-in against the server (Argon2id, httpOnly cookie) instead of the old browser-only password
   • "Live Orders": every order customers placed, from any device
   • "Messages": contact-form messages from any device
   Loaded after admin.js. When config.js has no API address (plain local dev) this file
   does nothing and the old browser-only admin keeps working.
   All text coming from customers is escaped with escapeHTML before it is rendered.
   ================================================================ */
(function(){
  if (typeof ALT_API === "undefined" || !ALT_API.configured()) return;

  /* ---------------- server sign-in ---------------- */
  const FLAG = "alt_admin_srv_ok";
  const flag = {
    get(){ try { return sessionStorage.getItem(FLAG) === "1"; } catch (e) { return false; } },
    set(on){ try { on ? sessionStorage.setItem(FLAG, "1") : sessionStorage.removeItem(FLAG); } catch (e) { /* private mode */ } },
  };
  const localIsLoggedIn = AdminAuth.isLoggedIn.bind(AdminAuth);
  const localLogout = AdminAuth.logout.bind(AdminAuth);

  AdminAuth.login = async function(email, password){
    let res;
    try { res = await ALT_API.post("/api/admin/login", { email: String(email || "").trim(), password: String(password || "") }); }
    catch (e) { return { ok: false, error: "Can't reach the server. Try again in a moment." }; }
    if (!res.ok) return { ok: false, error: res.status === 429 ? "Too many attempts. Try again in a few minutes." : "Incorrect email or password." };
    flag.set(true);
    await this.ensureSeeded();
    localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify({ loggedInAt: Date.now(), expiresAt: Date.now() + ADMIN_SESSION_LIFETIME_MS }));
    return { ok: true };
  };
  AdminAuth.isLoggedIn = function(){ return flag.get() && localIsLoggedIn(); };
  AdminAuth.logout = function(){
    flag.set(false);
    ALT_API.post("/api/admin/logout", {}).catch(() => {});
    localLogout();
  };

  /* A 401 means the server session ended — go back to the sign-in screen. */
  function sessionEnded(){ flag.set(false); localLogout(); location.reload(); }

  /* ---------------- helpers ---------------- */
  const E = escapeHTML;
  const shortRef = id => "ALT-" + String(id || "").slice(0, 8).toUpperCase();
  const money = n => bdt(Number(n) || 0);
  const minor = n => bdt((Number(n) || 0) / 100);
  const when = ms => new Date(ms).toLocaleString();
  const NEXT = {
    pending: ["confirmed", "cancelled"], confirmed: ["packed", "cancelled"], packed: ["shipped", "cancelled"],
    shipped: ["out-for-delivery"], "out-for-delivery": ["delivered"], delivered: ["returned"],
  };
  const LABEL = {
    pending: "Pending", confirmed: "Confirmed", packed: "Packed", shipped: "Shipped",
    "out-for-delivery": "Out for delivery", delivered: "Delivered", cancelled: "Cancelled", returned: "Returned",
  };
  const BADGE = { pending: "badge-warn", cancelled: "badge-bad", returned: "badge-bad", delivered: "badge-good", confirmed: "badge-good" };

  async function api(method, path, body){
    const res = await fetch(ALT_API.base + path, {
      method, credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { sessionEnded(); throw new Error("signed out"); }
    let data = {};
    try { data = await res.json(); } catch (e) { /* empty body */ }
    return { ok: res.ok && data.ok !== false, status: res.status, data };
  }

  /* ---------------- register nav + views ---------------- */
  ADMIN_NAV.unshift({ group: "Live Store", items: [
    { key: "live-orders", label: "Live Orders", icon: `<path d="M4 7h16l-1.5 13h-13z"/><path d="M8 7V5a4 4 0 0 1 8 0v2"/>` },
    { key: "live-messages", label: "Messages", icon: `<path d="M4 5h16v11H8l-4 4z"/>` },
  ]});
  VIEW_TITLES["live-orders"] = "Live Orders";
  VIEW_TITLES["live-messages"] = "Messages";
  const content = document.getElementById("admin-content");
  ["live-orders", "live-messages"].forEach(name => {
    const div = document.createElement("div");
    div.className = "admin-view"; div.dataset.view = name; div.id = "view-" + name;
    content.appendChild(div);
  });

  /* ---------------- Live Orders ---------------- */
  let liveOrders = [];
  VIEW_RENDERERS["live-orders"] = async function(){
    const root = document.getElementById("view-live-orders");
    root.innerHTML = `
      <div class="flex items-center justify-between mb-5 flex-wrap gap-3" data-enter>
        <h2 class="font-display text-2xl font-medium">Live Orders</h2>
      </div>
      <div class="panel" data-enter><div id="lo-body" class="text-sm text-[var(--alt-muted)]">Loading…</div></div>`;
    root.querySelectorAll("[data-enter]").forEach(el => el.classList.add("in"));
    await loadOrders();
  };

  async function loadOrders(){
    const body = document.getElementById("lo-body");
    if (!body) return;
    try {
      const res = await api("GET", "/api/admin/orders");
      if (!res.ok) { body.textContent = "Couldn't load orders."; return; }
      liveOrders = res.data.orders || [];
    } catch (e) { return; }
    if (!liveOrders.length) { body.textContent = "No orders yet. Orders customers place will appear here, from any device."; return; }
    body.innerHTML = `<div style="overflow-x:auto;"><table class="adm-table" style="width:100%;"><thead><tr>
      <th>Order</th><th>Placed</th><th>Customer</th><th>Total</th><th>Payment</th><th>Status</th><th></th></tr></thead><tbody>
      ${liveOrders.map((o, i) => `<tr>
        <td class="font-mono text-xs">${E(shortRef(o.id))}</td>
        <td class="text-xs">${E(when(o.createdAt))}</td>
        <td class="text-xs">${E(o.customer && o.customer.name)}<br><span class="text-[var(--alt-muted)]">${E(o.customer && o.customer.phone)}</span></td>
        <td class="font-mono text-xs">${E(money(o.total))}</td>
        <td class="text-xs">${E(o.paymentMethod === "online" ? "Online" : o.paymentMethod === "cod" ? "Cash on delivery" : ({ bkash: "bKash", nagad: "Nagad", rocket: "Rocket" })[o.paymentMethod] || o.paymentMethod)}<br><span class="text-[var(--alt-muted)]">${E(o.paymentStatus)}</span></td>
        <td><span class="badge ${BADGE[o.status] || "badge-neutral"}"><span class="badge-dot"></span>${E(LABEL[o.status] || o.status)}</span></td>
        <td><button class="adm-btn adm-btn-ghost" data-open="${i}">Open</button></td>
      </tr>`).join("")}</tbody></table></div>`;
    body.querySelectorAll("[data-open]").forEach(b => b.addEventListener("click", () => openOrder(liveOrders[Number(b.dataset.open)])));
  }

  function openOrder(o){
    const a = o.shippingAddress || {};
    const next = NEXT[o.status] || [];
    const items = (o.items || []).map(it => `
      <div class="flex items-center justify-between text-sm py-1.5">
        <span>${E(it.name)} × ${E(it.qty)}${it.size ? " · " + E(it.size) : ""}${it.color ? " · " + E(it.color) : ""}</span>
        <span class="font-mono">${E(minor(it.unitMinor * it.qty))}</span>
      </div>`).join("");
    const body = `
      <p class="text-xs text-[var(--alt-muted)] font-mono mb-3">${E(shortRef(o.id))} · ${E(when(o.createdAt))}</p>
      <p class="field-label mb-1">Customer</p>
      <p class="text-sm mb-4">${E(o.customer && o.customer.name)}<br>${E(o.customer && o.customer.phone)}<br>${E(o.customer && o.customer.email)}</p>
      <p class="field-label mb-1">Deliver to</p>
      <p class="text-sm mb-4">${E([a.street, a.apartment, a.area, a.upazila, a.district, a.division, a.postal].filter(Boolean).join(", "))}</p>
      <p class="field-label mb-1">Items</p>${items}
      <div class="text-sm mt-3" style="border-top:1px solid var(--alt-border);padding-top:10px;">
        <div class="flex justify-between"><span>Subtotal</span><span class="font-mono">${E(minor(o.subtotal))}</span></div>
        <div class="flex justify-between"><span>Discount${o.couponCode ? " (" + E(o.couponCode) + ")" : ""}</span><span class="font-mono">-${E(minor(o.discount))}</span></div>
        <div class="flex justify-between"><span>Shipping (${E(o.deliveryMethod)})</span><span class="font-mono">${E(minor(o.shipping))}</span></div>
        <div class="flex justify-between"><span>Tax</span><span class="font-mono">${E(minor(o.tax))}</span></div>
        <div class="flex justify-between font-medium"><span>Total</span><span class="font-mono">${E(money(o.total))}</span></div>
      </div>
      <p class="text-xs mt-3">Payment: ${E(o.paymentMethod)} — ${E(o.paymentStatus)}</p>
      ${o.notes ? `<p class="field-label mt-4 mb-1">Customer note</p><p class="text-sm">${E(o.notes)}</p>` : ""}
      ${o.wallet && o.wallet.status === "pending" ? `
        <div class="mt-5 p-3" style="border:1px solid var(--alt-border);border-radius:12px;">
          <p class="field-label mb-1">Check your ${E(o.paymentMethod)} app</p>
          <p class="text-xs mb-2">Customer's transaction ID: <strong>${E(o.wallet.reference)}</strong> · sent to ${E(o.wallet.recipient)} · expected ${E(money(o.total))}</p>
          <input id="lo-w-amount" class="adm-input" type="number" step="0.01" placeholder="Amount you received ৳" style="width:200px;">
          <div class="mt-2 flex gap-2"><button id="lo-w-ok" class="adm-btn adm-btn-primary">Payment received</button><button id="lo-w-no" class="adm-btn adm-btn-ghost">Not received — cancel</button></div>
        </div>` : ""}
      ${o.paymentStatus === "paid" && ["returned", "confirmed", "packed"].includes(o.status) ? `
        <div class="mt-5 p-3" style="border:1px solid var(--alt-border);border-radius:12px;">
          <p class="field-label mb-1">Refund</p>
          <p class="text-xs mb-2">Send the money back yourself first, then record the reference here.</p>
          <input id="lo-r-ref" class="adm-input" placeholder="Refund reference / transaction ID" style="width:260px;">
          <button id="lo-r-go" class="adm-btn adm-btn-ghost">Record refund</button>
        </div>` : ""}
      <p id="lo-msg" class="text-xs mt-4" style="min-height:1em;"></p>`;
    const foot = next.length ? `
      <select id="lo-next" class="adm-input">${next.map(s => `<option value="${E(s)}">${E(LABEL[s])}</option>`).join("")}</select>
      <button id="lo-apply" class="adm-btn adm-btn-primary">Update status</button>` : `<span class="text-xs text-[var(--alt-muted)]">No further status changes.</span>`;
    openDrawer("Order " + shortRef(o.id), body, foot);
    const base = "/api/admin/orders/" + encodeURIComponent(o.id);
    const done = msg => async ok => { if (ok){ closeDrawer(); loadOrders(); } };
    const wOk = document.getElementById("lo-w-ok");
    if (wOk){
      wOk.addEventListener("click", async () => done()(await mutate("PATCH", base + "/wallet-payment", { status: "verified", amount: Number(document.getElementById("lo-w-amount").value) }, "Payment verified — order confirmed.")));
      document.getElementById("lo-w-no").addEventListener("click", async () => done()(await mutate("PATCH", base + "/wallet-payment", { status: "rejected" }, "Order cancelled and stock released.")));
    }
    const rGo = document.getElementById("lo-r-go");
    if (rGo) rGo.addEventListener("click", async () => done()(await mutate("POST", base + "/refund", { reference: document.getElementById("lo-r-ref").value.trim() }, "Refund recorded.")));
    const apply = document.getElementById("lo-apply");
    if (apply) apply.addEventListener("click", async () => {
      const status = document.getElementById("lo-next").value;
      const msg = document.getElementById("lo-msg");
      apply.disabled = true;
      try {
        const res = await api("PATCH", `/api/admin/orders/${encodeURIComponent(o.id)}/status`, { status });
        if (!res.ok) { msg.textContent = (res.data && res.data.error) || "Couldn't update."; apply.disabled = false; return; }
        closeDrawer();
        adminToast("Order updated.");
        loadOrders();
      } catch (e) { apply.disabled = false; }
    });
  }

  /* ---------------- Messages ---------------- */
  VIEW_RENDERERS["live-messages"] = async function(){
    const root = document.getElementById("view-live-messages");
    root.innerHTML = `
      <div class="flex items-center justify-between mb-5 flex-wrap gap-3" data-enter>
        <h2 class="font-display text-2xl font-medium">Messages</h2>
      </div>
      <div class="panel" data-enter><div id="lm-body" class="text-sm text-[var(--alt-muted)]">Loading…</div></div>`;
    root.querySelectorAll("[data-enter]").forEach(el => el.classList.add("in"));
    const body = document.getElementById("lm-body");
    let tickets = [];
    try {
      const res = await api("GET", "/api/admin/tickets");
      if (!res.ok) { body.textContent = "Couldn't load messages."; return; }
      tickets = res.data.tickets || [];
    } catch (e) { return; }
    if (!tickets.length) { body.textContent = "No messages yet. Contact-form messages from any device will appear here."; return; }
    body.innerHTML = tickets.map(t => `
      <div class="mb-4 pb-4" style="border-bottom:1px solid var(--alt-border);">
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <p class="text-sm font-medium">${E(t.subject)}</p>
          <span class="text-xs text-[var(--alt-muted)] font-mono">${E(when(t.created_at))}</span>
        </div>
        <p class="text-xs text-[var(--alt-muted)] mt-1">${E(t.name)} · <a href="mailto:${E(t.email)}" class="underline">${E(t.email)}</a></p>
        <p class="text-sm mt-2" style="white-space:pre-wrap;">${E(t.message)}</p>
        <div class="mt-2 flex items-center gap-2"><span class="badge ${t.status === "closed" ? "badge-neutral" : "badge-warn"}">${E(t.status || "open")}</span>
          <button class="adm-btn adm-btn-ghost" data-t="${E(t.id)}" data-s="${t.status === "closed" ? "open" : "closed"}">${t.status === "closed" ? "Reopen" : "Mark done"}</button></div>
      </div>`).join("");
    body.querySelectorAll("[data-t]").forEach(b => b.addEventListener("click", () => mutate("PATCH", "/api/admin/tickets/" + encodeURIComponent(b.dataset.t), { status: b.dataset.s }, "Updated.", VIEW_RENDERERS["live-messages"])));
  };

  /* ================================================================
     MORE LIVE VIEWS: overview, products, coupons, customers, returns, settings
     ================================================================ */
  const liveItems = ADMIN_NAV[0].items;
  const ICON = {
    stats: `<path d="M4 20V10M12 20V4M20 20v-6"/>`, products: `<path d="M6 8h12l-1 12H7z"/><path d="M9 8a3 3 0 016 0"/>`,
    coupons: `<path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8z"/>`,
    customers: `<circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.5-6 8-6s8 2 8 6"/>`,
    returns: `<path d="M4 4v6h6M20 20v-6h-6"/><path d="M4.5 15a8 8 0 0 0 14 4.2M19.5 9A8 8 0 0 0 5.5 4.8"/>`,
    settings: `<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>`,
  };
  function addView(key, label, icon, render, first){
    const item = { key, label, icon };
    first ? liveItems.unshift(item) : liveItems.push(item);
    VIEW_TITLES[key] = label;
    const div = document.createElement("div");
    div.className = "admin-view"; div.dataset.view = key; div.id = "view-" + key;
    content.appendChild(div);
    VIEW_RENDERERS[key] = render;
  }
  function shell(key, title, extraHead){
    const root = document.getElementById("view-" + key);
    root.innerHTML = `
      <div class="flex items-center justify-between mb-5 flex-wrap gap-3" data-enter>
        <h2 class="font-display text-2xl font-medium">${E(title)}</h2>${extraHead || ""}
      </div>
      <div class="panel" data-enter><div id="body-${key}" class="text-sm text-[var(--alt-muted)]">Loading…</div></div>`;
    root.querySelectorAll("[data-enter]").forEach(el => el.classList.add("in"));
    return document.getElementById("body-" + key);
  }
  const num = v => (v === "" || v == null) ? null : Number(v);
  async function mutate(method, path, body, okMsg, reload){
    try {
      const res = await api(method, path, body);
      if (!res.ok){ adminToast((res.data && res.data.error) || "That didn't work."); return false; }
      if (okMsg) adminToast(okMsg);
      if (reload) reload();
      return true;
    } catch (e) { return false; }
  }

  /* ---- Overview ---- */
  addView("live-stats", "Overview", ICON.stats, async function(){
    const body = shell("live-stats", "Overview");
    let d;
    try { const res = await api("GET", "/api/admin/stats"); if (!res.ok){ body.textContent = "Couldn't load."; return; } d = res.data; } catch (e) { return; }
    const orders30 = d.daily.reduce((s, x) => s + x.orders, 0), revenue30 = d.daily.reduce((s, x) => s + x.revenue, 0);
    body.innerHTML = `
      <div class="flex gap-6 flex-wrap mb-6">
        <div><p class="field-label">Orders, last 30 days</p><p class="text-2xl font-display">${E(orders30)}</p></div>
        <div><p class="field-label">Paid revenue, last 30 days</p><p class="text-2xl font-display">${E(money(revenue30))}</p></div>
        <div><p class="field-label">Waiting for payment</p><p class="text-2xl font-display">${E(d.pendingPaymentCount)}</p></div>
      </div>
      <p class="field-label mb-2">Last 14 days</p>
      <table class="adm-table" style="width:100%;max-width:520px;"><thead><tr><th>Date</th><th>Orders</th><th>Paid revenue</th></tr></thead><tbody>
      ${d.daily.slice(-14).reverse().map(x => `<tr><td class="text-xs font-mono">${E(x.date)}</td><td>${E(x.orders)}</td><td class="font-mono text-xs">${E(money(x.revenue))}</td></tr>`).join("")}
      </tbody></table>
      <p class="field-label mt-6 mb-2">Low stock (5 or fewer)</p>
      ${d.lowStock.length ? d.lowStock.map(p => `<p class="text-sm">${E(p.name)} — <strong>${E(p.stock)}</strong> left</p>`).join("") : "<p class='text-sm'>Nothing running low.</p>"}`;
  }, true);

  /* ---- Products ---- */
  addView("live-products", "Products", ICON.products, async function load(){
    const body = shell("live-products", "Products");
    let products;
    try { const res = await api("GET", "/api/admin/products"); if (!res.ok){ body.textContent = "Couldn't load."; return; } products = res.data.products; } catch (e) { return; }
    body.innerHTML = `
      <div class="mb-5 p-4" style="border:1px solid var(--alt-border);border-radius:14px;">
        <p class="field-label mb-2">Add product</p>
        <div class="flex gap-2 flex-wrap">
          <input id="np-name" class="adm-input" placeholder="Name" style="min-width:200px;">
          <input id="np-price" class="adm-input" type="number" step="0.01" placeholder="Price ৳" style="width:110px;">
          <input id="np-sale" class="adm-input" type="number" step="0.01" placeholder="Sale ৳ (optional)" style="width:150px;">
          <input id="np-stock" class="adm-input" type="number" placeholder="Stock" style="width:90px;">
          <input id="np-colors" class="adm-input" placeholder="Colors, comma separated" style="width:190px;">
          <input id="np-sizes" class="adm-input" placeholder="Sizes, comma separated" style="width:170px;">
          <input id="np-img" class="adm-input" placeholder="Photo URL (https://…)" style="min-width:260px;">
          <input id="np-desc" class="adm-input" placeholder="Short description" style="min-width:260px;">
          <button id="np-add" class="adm-btn adm-btn-primary">Add</button>
        </div>
      </div>
      <div style="overflow-x:auto;"><table class="adm-table" style="width:100%;"><thead><tr><th>#</th><th>Name</th><th>Price ৳</th><th>Sale ৳</th><th>Stock</th><th>Visible</th><th></th></tr></thead><tbody>
      ${products.map(p => `<tr data-id="${E(p.id)}">
        <td class="text-xs font-mono">${E(p.id)}</td>
        <td><input class="adm-input" data-f="name" value="${E(p.name)}" style="min-width:180px;"></td>
        <td><input class="adm-input" data-f="price" type="number" step="0.01" value="${E(p.price)}" style="width:100px;"></td>
        <td><input class="adm-input" data-f="salePrice" type="number" step="0.01" value="${p.salePrice == null ? "" : E(p.salePrice)}" style="width:100px;"></td>
        <td><input class="adm-input" data-f="stock" type="number" value="${E(p.stock)}" style="width:80px;"></td>
        <td><input type="checkbox" data-f="enabled" ${p.enabled ? "checked" : ""}></td>
        <td><button class="adm-btn adm-btn-ghost" data-save>Save</button> <button class="adm-btn adm-btn-ghost" data-details>Details</button></td></tr>`).join("")}
      </tbody></table></div>`;
    document.getElementById("np-add").addEventListener("click", () => {
      const list = v => String(v).split(",").map(s => s.trim()).filter(Boolean);
      mutate("POST", "/api/admin/products", {
        name: document.getElementById("np-name").value.trim(), price: num(document.getElementById("np-price").value),
        salePrice: num(document.getElementById("np-sale").value), stock: num(document.getElementById("np-stock").value),
        colors: list(document.getElementById("np-colors").value), sizes: list(document.getElementById("np-sizes").value),
        img: document.getElementById("np-img").value.trim() || undefined, desc: document.getElementById("np-desc").value.trim() || undefined,
      }, "Product added.", load);
    });
    body.querySelectorAll("[data-details]").forEach(btn => btn.addEventListener("click", () => {
      const p = products.find(x => String(x.id) === btn.closest("tr").dataset.id);
      if (p) openProductDetails(p, load);
    }));
    body.querySelectorAll("[data-save]").forEach(btn => btn.addEventListener("click", () => {
      const row = btn.closest("tr"), f = k => row.querySelector(`[data-f="${k}"]`);
      mutate("PATCH", "/api/admin/products/" + encodeURIComponent(row.dataset.id), {
        name: f("name").value.trim(), price: num(f("price").value), salePrice: num(f("salePrice").value),
        stock: num(f("stock").value), enabled: f("enabled").checked,
      }, "Saved.");
    }));
  });

  /* ---- Coupons ---- */
  addView("live-coupons", "Coupons", ICON.coupons, async function load(){
    const body = shell("live-coupons", "Coupons");
    let coupons;
    try { const res = await api("GET", "/api/admin/coupons"); if (!res.ok){ body.textContent = "Couldn't load."; return; } coupons = res.data.coupons; } catch (e) { return; }
    body.innerHTML = `
      <div class="mb-5 p-4" style="border:1px solid var(--alt-border);border-radius:14px;">
        <p class="field-label mb-2">New coupon</p>
        <div class="flex gap-2 flex-wrap">
          <input id="nc-code" class="adm-input" placeholder="CODE" style="width:130px;">
          <select id="nc-type" class="adm-input"><option value="percentage">Percentage %</option><option value="fixed">Fixed ৳</option><option value="free-shipping">Free shipping</option></select>
          <input id="nc-value" class="adm-input" type="number" step="0.01" placeholder="Value" style="width:90px;">
          <input id="nc-min" class="adm-input" type="number" placeholder="Min purchase ৳" style="width:140px;">
          <input id="nc-max" class="adm-input" type="number" placeholder="Max discount ৳" style="width:140px;">
          <input id="nc-limit" class="adm-input" type="number" placeholder="Usage limit" style="width:110px;">
          <input id="nc-expiry" class="adm-input" type="date" title="Expires (optional)">
          <button id="nc-add" class="adm-btn adm-btn-primary">Create</button>
        </div>
      </div>
      ${coupons.length ? `<div style="overflow-x:auto;"><table class="adm-table" style="width:100%;"><thead><tr><th>Code</th><th>Type</th><th>Value</th><th>Min</th><th>Used</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>
      ${coupons.map(c => `<tr><td class="font-mono text-xs">${E(c.code)}</td><td class="text-xs">${E(c.type)}</td>
        <td class="text-xs">${E(c.type === "percentage" ? c.value + "%" : c.type === "fixed" ? money(c.value) : "—")}${c.maxDiscount != null ? ` (max ${E(money(c.maxDiscount))})` : ""}</td>
        <td class="text-xs">${E(money(c.minPurchase))}</td><td class="text-xs">${E(c.usedCount)}${c.usageLimit ? " / " + E(c.usageLimit) : ""}</td>
        <td class="text-xs">${c.expiry ? E(new Date(c.expiry).toLocaleDateString()) : "—"}</td>
        <td><span class="badge ${c.enabled ? "badge-good" : "badge-neutral"}">${c.enabled ? "Active" : "Disabled"}</span></td>
        <td>${c.enabled ? `<button class="adm-btn adm-btn-ghost" data-off="${E(c.code)}">Disable</button>` : ""}</td></tr>`).join("")}
      </tbody></table></div>` : "No coupons yet."}`;
    document.getElementById("nc-add").addEventListener("click", () => {
      const type = document.getElementById("nc-type").value, exp = document.getElementById("nc-expiry").value;
      mutate("POST", "/api/admin/coupons", {
        code: document.getElementById("nc-code").value.trim(), type, value: type === "free-shipping" ? undefined : num(document.getElementById("nc-value").value),
        minPurchase: num(document.getElementById("nc-min").value) || 0, maxDiscount: num(document.getElementById("nc-max").value),
        usageLimit: num(document.getElementById("nc-limit").value), expiry: exp ? new Date(exp + "T23:59:59").getTime() : undefined,
      }, "Coupon created.", load);
    });
    body.querySelectorAll("[data-off]").forEach(b => b.addEventListener("click", () => mutate("PATCH", "/api/admin/coupons/" + encodeURIComponent(b.dataset.off), { enabled: false }, "Coupon disabled.", load)));
  });

  /* ---- Customers ---- */
  addView("live-customers", "Customers", ICON.customers, async function(){
    const body = shell("live-customers", "Customers");
    let customers;
    try { const res = await api("GET", "/api/admin/customers"); if (!res.ok){ body.textContent = "Couldn't load."; return; } customers = res.data.customers; } catch (e) { return; }
    body.innerHTML = customers.length ? `<div style="overflow-x:auto;"><table class="adm-table" style="width:100%;"><thead><tr><th>Name</th><th>Email</th><th>Orders</th><th>Paid total</th></tr></thead><tbody>
      ${customers.map(c => `<tr><td>${E(c.name)}</td><td class="text-xs">${E(c.email)}</td><td>${E(c.orderCount)}</td><td class="font-mono text-xs">${E(money(c.totalSpent))}</td></tr>`).join("")}</tbody></table></div>` : "No customer accounts yet.";
  });

  /* ---- Returns ---- */
  addView("live-returns", "Returns", ICON.returns, async function load(){
    const body = shell("live-returns", "Returns");
    let list;
    try { const res = await api("GET", "/api/admin/returns"); if (!res.ok){ body.textContent = "Couldn't load."; return; } list = res.data.returns; } catch (e) { return; }
    body.innerHTML = list.length ? list.map(r => `<div class="mb-4 pb-4" style="border-bottom:1px solid var(--alt-border);">
        <p class="text-sm"><span class="font-mono text-xs">${E(shortRef(r.order_id))}</span> · <span class="badge ${r.status === "approved" ? "badge-good" : r.status === "pending" ? "badge-warn" : "badge-neutral"}">${E(r.status)}</span> · <span class="text-xs text-[var(--alt-muted)]">${E(when(r.created_at))}</span></p>
        <p class="text-sm mt-1" style="white-space:pre-wrap;">${E(r.reason)}</p>
        ${r.status === "pending" ? `<div class="mt-2 flex gap-2"><button class="adm-btn adm-btn-primary" data-ok="${E(r.order_id)}">Approve</button><button class="adm-btn adm-btn-ghost" data-no="${E(r.order_id)}">Reject</button></div>` : ""}
        ${r.status === "approved" ? `<p class="text-xs mt-1 text-[var(--alt-muted)]">After the item arrives, set the order to "Returned" in Live Orders, then record the refund there.</p>` : ""}
      </div>`).join("") : "No return requests.";
    body.querySelectorAll("[data-ok]").forEach(b => b.addEventListener("click", () => mutate("PATCH", "/api/admin/returns/" + encodeURIComponent(b.dataset.ok), { status: "approved" }, "Return approved.", load)));
    body.querySelectorAll("[data-no]").forEach(b => b.addEventListener("click", () => mutate("PATCH", "/api/admin/returns/" + encodeURIComponent(b.dataset.no), { status: "rejected" }, "Return rejected.", load)));
  });

  /* ---- Checkout settings ---- */
  addView("live-settings", "Delivery & Wallets", ICON.settings, async function load(){
    const body = shell("live-settings", "Delivery & Wallets");
    let s;
    try { const res = await api("GET", "/api/admin/checkout/settings"); if (!res.ok){ body.textContent = "Couldn't load."; return; } s = res.data.settings; } catch (e) { return; }
    body.innerHTML = `
      <p class="field-label mb-2">Delivery methods</p>
      <div style="overflow-x:auto;"><table class="adm-table" style="width:100%;"><thead><tr><th>ID</th><th>Label</th><th>Shown ETA</th><th>Days</th><th>Dhaka ৳</th><th>Outside ৳</th><th>On</th></tr></thead><tbody>
      ${s.deliveryMethods.map(m => `<tr data-id="${E(m.id)}"><td class="text-xs font-mono">${E(m.id)}</td>
        <td><input class="adm-input" data-f="label" value="${E(m.label)}"></td><td><input class="adm-input" data-f="eta" value="${E(m.eta)}"></td>
        <td><input class="adm-input" data-f="etaDays" type="number" value="${E(m.etaDays)}" style="width:70px;"></td>
        <td><input class="adm-input" data-f="priceDhaka" type="number" step="0.01" value="${E(m.priceDhaka)}" style="width:90px;"></td>
        <td><input class="adm-input" data-f="priceOutside" type="number" step="0.01" value="${E(m.priceOutside)}" style="width:90px;"></td>
        <td><input type="checkbox" data-f="enabled" ${m.enabled ? "checked" : ""}></td></tr>`).join("")}</tbody></table></div>
      <p class="field-label mt-5 mb-2">Free shipping above ৳ (blank = never)</p>
      <input id="st-free" class="adm-input" type="number" value="${s.freeShippingThreshold == null ? "" : E(s.freeShippingThreshold)}" style="width:160px;">
      <p class="field-label mt-5 mb-2">Your mobile wallet numbers (customers send money here)</p>
      <div class="flex gap-2 flex-wrap">
        ${["bkash", "nagad", "rocket"].map(w => `<input class="adm-input" id="st-w-${w}" placeholder="${w} 01XXXXXXXXX" value="${E((s.walletNumbers || {})[w] || "")}" style="width:190px;">`).join("")}
      </div>
      <p class="text-xs mt-2">A wallet is offered at checkout only when its number is filled in.</p>
      <button id="st-save" class="adm-btn adm-btn-primary mt-4">Save settings</button>`;
    document.getElementById("st-save").addEventListener("click", () => {
      const deliveryMethods = [...body.querySelectorAll("tbody tr")].map(row => {
        const f = k => row.querySelector(`[data-f="${k}"]`);
        return { id: row.dataset.id, label: f("label").value.trim(), eta: f("eta").value.trim(), etaDays: num(f("etaDays").value),
          priceDhaka: num(f("priceDhaka").value), priceOutside: num(f("priceOutside").value), enabled: f("enabled").checked };
      });
      const walletNumbers = {};
      ["bkash", "nagad", "rocket"].forEach(w => { walletNumbers[w] = document.getElementById("st-w-" + w).value.trim(); });
      mutate("PATCH", "/api/admin/checkout/settings", { deliveryMethods, freeShippingThreshold: num(document.getElementById("st-free").value), walletNumbers }, "Settings saved.", load);
    });
  });


  /* ---- Product details drawer (photos, description, tags, specs) ---- */
  function openProductDetails(p, reload){
    const specs = Object.entries(p.specs || {}).map(([k, v]) => k + ": " + v).join("\n");
    const body = `
      <p class="text-xs text-[var(--alt-muted)] mb-3">Photos must be https links (host them on any image service). Text is shown to customers.</p>
      <label class="field-label">Brand</label><input id="pd-brand" class="adm-input mb-3" style="width:100%;" value="${E(p.brand || "")}">
      <label class="field-label">Main photo URL</label><input id="pd-img" class="adm-input mb-3" style="width:100%;" value="${E(p.img || "")}">
      <label class="field-label">More photo URLs (one per line)</label><textarea id="pd-gallery" class="adm-input mb-3" rows="3" style="width:100%;">${E((p.gallery || []).join("\n"))}</textarea>
      <label class="field-label">Description</label><textarea id="pd-desc" class="adm-input mb-3" rows="4" style="width:100%;">${E(p.desc || "")}</textarea>
      <label class="field-label">Tags (comma separated, lowercase-with-dashes, e.g. tech, new-arrivals)</label><input id="pd-tags" class="adm-input mb-3" style="width:100%;" value="${E((p.tags || []).join(", "))}">
      <label class="field-label">Badge (e.g. New, Trending — optional)</label><input id="pd-badge" class="adm-input mb-3" style="width:100%;" value="${E(p.badge || "")}">
      <label class="field-label">Colors (hex, comma separated)</label><input id="pd-colors" class="adm-input mb-3" style="width:100%;" value="${E((p.colors || []).join(", "))}">
      <label class="field-label">Sizes (comma separated)</label><input id="pd-sizes" class="adm-input mb-3" style="width:100%;" value="${E((p.sizes || []).join(", "))}">
      <label class="field-label">Specs (one per line, "Label: value")</label><textarea id="pd-specs" class="adm-input mb-3" rows="5" style="width:100%;">${E(specs)}</textarea>
      <p id="pd-msg" class="text-xs" style="min-height:1em;"></p>`;
    openDrawer("Details — " + p.name, body, `<button id="pd-save" class="adm-btn adm-btn-primary">Save details</button>`);
    document.getElementById("pd-save").addEventListener("click", async () => {
      const list = v => String(v).split(",").map(x => x.trim()).filter(Boolean);
      const specsObj = {};
      document.getElementById("pd-specs").value.split("\n").forEach(line => { const i = line.indexOf(":"); if (i > 0 && line.slice(i + 1).trim()) specsObj[line.slice(0, i).trim()] = line.slice(i + 1).trim(); });
      const res = await api("PATCH", "/api/admin/products/" + encodeURIComponent(p.id), {
        brand: document.getElementById("pd-brand").value.trim(), img: document.getElementById("pd-img").value.trim() || null,
        gallery: document.getElementById("pd-gallery").value.split("\n").map(x => x.trim()).filter(Boolean),
        desc: document.getElementById("pd-desc").value.trim(), tags: list(document.getElementById("pd-tags").value),
        badge: document.getElementById("pd-badge").value.trim() || null, colors: list(document.getElementById("pd-colors").value),
        sizes: list(document.getElementById("pd-sizes").value), specs: specsObj,
      }).catch(() => ({ ok: false, data: {} }));
      if (!res.ok){ document.getElementById("pd-msg").textContent = (res.data && res.data.error) || "That didn't save."; return; }
      closeDrawer(); adminToast("Details saved."); reload();
    });
  }

  /* ---- Reviews moderation ---- */
  addView("live-reviews", "Reviews", `<path d="M12 17.3l-5.4 3 1-6-4.6-4 6.1-.6L12 4l2.9 5.7 6.1.6-4.6 4 1 6z"/>`, async function load(){
    const body = shell("live-reviews", "Reviews", `<select id="rv-filter" class="adm-input"><option value="pending">Waiting for approval</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select>`);
    const filter = document.getElementById("rv-filter");
    filter.value = load.status || "pending";
    filter.addEventListener("change", () => { load.status = filter.value; load(); });
    let list;
    try { const res = await api("GET", "/api/admin/reviews?status=" + encodeURIComponent(filter.value)); if (!res.ok){ body.textContent = "Couldn't load."; return; } list = res.data.reviews; } catch (e) { return; }
    body.innerHTML = list.length ? list.map(r => `<div class="mb-4 pb-4" style="border-bottom:1px solid var(--alt-border);">
        <p class="text-sm">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)} <span class="text-xs text-[var(--alt-muted)]">· ${E(r.author)} · product #${E(r.productId)} · ${E(when(r.at || r.createdAt))}</span></p>
        <p class="text-sm mt-1" style="white-space:pre-wrap;">${E(r.text)}</p>
        ${r.reply ? `<p class="text-xs mt-1 text-[var(--alt-muted)]">Your reply: ${E(r.reply)}</p>` : ""}
        <div class="mt-2 flex gap-2 flex-wrap items-center">
          <input class="adm-input" data-reply="${E(r.id)}" placeholder="Public reply (optional)" style="min-width:220px;" value="${E(r.reply || "")}">
          <button class="adm-btn adm-btn-primary" data-act="approved" data-id="${E(r.id)}">${r.status === "approved" ? "Save reply" : "Approve"}</button>
          ${r.status !== "rejected" ? `<button class="adm-btn adm-btn-ghost" data-act="rejected" data-id="${E(r.id)}">Reject</button>` : ""}
          ${r.status === "approved" ? `<button class="adm-btn adm-btn-ghost" data-pin="${E(r.id)}" data-pinned="${r.pinned ? "1" : ""}">${r.pinned ? "Unpin" : "Pin to top"}</button>` : ""}
        </div></div>`).join("") : "Nothing here.";
    body.querySelectorAll("[data-act]").forEach(b => b.addEventListener("click", () => {
      const reply = body.querySelector(`[data-reply="${CSS.escape(b.dataset.id)}"]`).value.trim();
      mutate("PATCH", "/api/admin/reviews/" + encodeURIComponent(b.dataset.id), { status: b.dataset.act, reply }, "Review updated.", load);
    }));
    body.querySelectorAll("[data-pin]").forEach(b => b.addEventListener("click", () => mutate("PATCH", "/api/admin/reviews/" + encodeURIComponent(b.dataset.pin), { status: "approved", pinned: !b.dataset.pinned }, "Updated.", load)));
  });

  /* ---- Custom product requests ---- */
  const REQ_STATUSES = ["under-review", "quoted", "accepted", "declined", "completed"];   // what the server accepts (new requests start as "submitted")
  addView("live-requests", "Product Requests", `<path d="M9 3h6l1 4H8z"/><path d="M4 7h16l-1.5 13h-13z"/>`, async function load(){
    const body = shell("live-requests", "Product Requests");
    let list;
    try { const res = await api("GET", "/api/admin/custom-requests"); if (!res.ok){ body.textContent = "Couldn't load."; return; } list = res.data.requests; } catch (e) { return; }
    body.innerHTML = list.length ? list.map(r => `<div class="mb-4 pb-4" style="border-bottom:1px solid var(--alt-border);">
        <p class="text-sm font-medium">${E(r.name)} <span class="text-xs text-[var(--alt-muted)] font-normal">· <a class="underline" href="mailto:${E(r.email)}">${E(r.email)}</a> · ${E(when(r.createdAt))}</span></p>
        <p class="text-sm mt-1" style="white-space:pre-wrap;">${E(r.description)}</p>
        <p class="text-xs mt-1 text-[var(--alt-muted)]">${r.productName ? "Product: " + E(r.productName) + " · " : ""}Budget: ${E(r.budget || "—")} · Urgency: ${E(r.urgency)}${r.phone ? " · Phone: " + E(r.phone) : ""}${/^https:\/\//i.test(r.referenceUrl || "") ? ` · <a class="underline" target="_blank" rel="noopener noreferrer" href="${E(r.referenceUrl)}">reference link</a>` : ""}</p>
        <div class="mt-2 flex gap-2 flex-wrap items-center" data-req="${E(r.id)}">
          <select class="adm-input" data-f="status">${(REQ_STATUSES.includes(r.status) ? REQ_STATUSES : [r.status].concat(REQ_STATUSES)).map(s => `<option value="${E(s)}" ${s === r.status ? "selected" : ""}>${E(s)}</option>`).join("")}</select>
          <input class="adm-input" data-f="quote" type="number" step="0.01" placeholder="Quotation ৳" value="${r.quotation ? E(r.quotation.amount) : ""}" style="width:140px;">
          <input class="adm-input" data-f="notes" placeholder="Note to customer" value="${r.quotation ? E(r.quotation.notes || "") : ""}" style="min-width:200px;">
          <button class="adm-btn adm-btn-primary" data-save>Save</button>
        </div></div>`).join("") : "No product requests yet.";
    body.querySelectorAll("[data-req]").forEach(row => row.querySelector("[data-save]").addEventListener("click", () => {
      const q = row.querySelector('[data-f="quote"]').value;
      const body = { status: row.querySelector('[data-f="status"]').value };
      if (q !== "") body.quotation = { amount: Number(q), notes: row.querySelector('[data-f="notes"]').value.trim() };
      mutate("PATCH", "/api/admin/custom-requests/" + encodeURIComponent(row.dataset.req), body, "Saved.", load);
    }));
  });


  /* ================================================================
     LIVE UPDATES
     Every few seconds the panel asks the server what changed. New orders and messages show a
     toast right away (from any screen); the screen you are looking at repaints by itself when its
     data changed — but never while you are typing in it or have a side drawer open.
     ================================================================ */
  const POLL_MS = 5000;
  const WATCH = {
    "live-orders": "/api/admin/orders", "live-messages": "/api/admin/tickets", "live-stats": "/api/admin/stats",
    "live-customers": "/api/admin/customers", "live-returns": "/api/admin/returns", "live-requests": "/api/admin/custom-requests",
    "live-reviews": null,   // filter-dependent, handled below
  };
  const sigs = {};
  let seenOrders = null, seenTickets = null, seenRequests = null;

  function currentView(){ const v = document.querySelector(".admin-view.active"); return v ? v.dataset.view : null; }
  function userBusy(view){
    const root = document.getElementById("view-" + view);
    const a = document.activeElement;
    const typing = a && root && root.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
    const drawer = document.getElementById("adm-drawer");
    return typing || (drawer && drawer.classList.contains("open"));
  }
  async function peek(path){
    try { const res = await api("GET", path); return res.ok ? res.data : null; } catch (e) { return null; }
  }

  async function pollOnce(){
    if (document.hidden || !AdminAuth.isLoggedIn()) return;
    const view = currentView();

    // 1) orders + messages + product requests: announce what is new, whichever screen is open
    const news = [];   // one combined toast (a second toast would replace the first)
    const [orders, tickets, requests] = await Promise.all([peek("/api/admin/orders"), peek("/api/admin/tickets"), peek("/api/admin/custom-requests")]);
    if (orders){
      const ids = new Set((orders.orders || []).map(o => o.id));
      if (seenOrders){
        (orders.orders || []).filter(o => !seenOrders.has(o.id)).forEach(o => news.push("New order " + shortRef(o.id) + " · " + (o.customer && o.customer.name) + " · " + money(o.total)));
      }
      seenOrders = ids;
    }
    if (tickets){
      const ids = new Set((tickets.tickets || []).map(t => t.id));
      if (seenTickets) (tickets.tickets || []).filter(t => !seenTickets.has(t.id)).forEach(t => news.push("New message: " + t.subject));
      seenTickets = ids;
    }
    if (requests){
      const ids = new Set((requests.requests || []).map(r => r.id));
      if (seenRequests) (requests.requests || []).filter(r => !seenRequests.has(r.id)).forEach(r => news.push("New product request from " + r.name));
      seenRequests = ids;
    }
    if (news.length) adminToast(news.length > 2 ? news.length + " new updates — " + news[0] : news.join("  |  "));

    // 2) repaint the open screen if its data changed
    if (!view || !(view in WATCH)) return;
    let path = WATCH[view], data = null;
    if (view === "live-reviews"){ const f = document.getElementById("rv-filter"); path = "/api/admin/reviews?status=" + encodeURIComponent(f ? f.value : "pending"); }
    if (path === "/api/admin/orders") data = orders;
    else if (path === "/api/admin/tickets") data = tickets;
    else if (path === "/api/admin/custom-requests") data = requests;
    else data = await peek(path);
    if (!data) return;
    const sig = path + JSON.stringify(data);
    const changed = sigs[view] !== undefined && sigs[view] !== sig;
    sigs[view] = sig;
    if (changed && !userBusy(view)) VIEW_RENDERERS[view]();
  }
  // opening a screen resets its baseline so the first poll doesn't repaint needlessly
  // Opening a screen records what the server holds right now as its baseline, so a change that
  // lands a moment later is noticed (and not mistaken for what was already on screen).
  async function prime(view){
    if (!(view in WATCH)) return;
    let path = WATCH[view];
    if (view === "live-reviews"){ const f = document.getElementById("rv-filter"); path = "/api/admin/reviews?status=" + encodeURIComponent(f ? f.value : "pending"); }
    const data = await peek(path);
    if (data && sigs[view] === undefined) sigs[view] = path + JSON.stringify(data);
  }
  const baseSetView = window.setAdminView;
  window.setAdminView = function(name){ delete sigs[name]; const r = baseSetView.apply(this, arguments); prime(name); return r; };
  let polling = false;
  async function tick(){ if (polling) return; polling = true; try { await pollOnce(); } finally { polling = false; } }
  setInterval(tick, POLL_MS);
  tick();   // baseline for the "new order/message" toasts


  /* ---- Page Content: edit the text and photos of the public pages ---- */
  const CONTENT_PAGES = [["Home.html", "Home"], ["about.html", "About"], ["collections.html", "Collections"], ["store.html", "Store"], ["contact.html", "Contact"]];
  addView("live-content", "Page Content", `<path d="M5 4h14v16H5z"/><path d="M8 8h8M8 12h8M8 16h5"/>`, async function load(){
    const body = shell("live-content", "Page Content", `<select id="pc-page" class="adm-input">${CONTENT_PAGES.map(p => `<option value="${E(p[0])}">${E(p[1])} page</option>`).join("")}</select>`);
    const pick = document.getElementById("pc-page");
    pick.value = load.page || "about.html";
    pick.addEventListener("change", () => { load.page = pick.value; load(); });
    let html, current;
    try {
      const [pageRes, contentRes] = await Promise.all([fetch(pick.value, { cache: "no-store" }), api("GET", "/api/site-content").catch(() => null)]);
      html = await pageRes.text();
      current = (contentRes && contentRes.data && contentRes.data.content) || {};
    } catch (e) { body.textContent = "Couldn't load the page."; return; }
    const doc = new DOMParser().parseFromString(html, "text/html");
    const texts = [...doc.querySelectorAll("[data-cms]")].map(el => ({ key: el.getAttribute("data-cms"), tag: el.tagName.toLowerCase(), def: el.textContent.replace(/\s+/g, " ").trim() }));
    const imgs = [...doc.querySelectorAll("[data-cms-img]")].map(el => ({ key: el.getAttribute("data-cms-img"), def: el.getAttribute("src") || "" }));
    const TAG = { h1: "Main heading", h2: "Heading", h3: "Sub-heading", p: "Paragraph / label" };
    body.innerHTML = `
      <p class="text-xs mb-4">Change any text or photo below and press Save — the page updates for every visitor within seconds. Clear a box (or use Reset) to go back to the page's original text. Text only, no formatting.</p>
      ${imgs.length ? `<p class="field-label mb-2">Photos (paste a https:// link)</p>${imgs.map(i => `
        <div class="mb-4 flex gap-3 items-start" data-key="${E(i.key)}" data-def="${E(i.def)}" data-kind="img">
          <img src="${E(current[i.key] || i.def)}" alt="" style="width:92px;height:64px;object-fit:cover;border-radius:10px;border:1px solid var(--alt-border);">
          <div style="flex:1;min-width:0;"><input class="adm-input" style="width:100%;" data-f="v" value="${E(current[i.key] || "")}" placeholder="Original photo is used when this is empty">
          <p class="text-[11px] mt-1 text-[var(--alt-muted)] font-mono">${E(i.key)}${current[i.key] ? " · edited" : ""}</p></div></div>`).join("")}` : ""}
      <p class="field-label mb-2 mt-4">Text</p>
      ${texts.map(t => `
        <div class="mb-4" data-key="${E(t.key)}" data-def="${E(t.def)}" data-kind="text">
          <div class="flex items-center justify-between"><span class="text-[11px] text-[var(--alt-muted)] font-mono">${E(TAG[t.tag] || t.tag)} · ${E(t.key)}${current[t.key] ? " · edited" : ""}</span>
          <button type="button" class="text-xs underline" data-reset>Reset</button></div>
          <textarea class="adm-input mt-1" data-f="v" rows="${t.def.length > 140 ? 4 : t.def.length > 60 ? 2 : 1}" style="width:100%;">${E(current[t.key] || t.def)}</textarea>
        </div>`).join("")}
      <button id="pc-save" class="adm-btn adm-btn-primary">Save changes</button>`;
    body.querySelectorAll("[data-reset]").forEach(b => b.addEventListener("click", () => { const row = b.closest("[data-key]"); row.querySelector("[data-f]").value = row.dataset.def; }));
    document.getElementById("pc-save").addEventListener("click", () => {
      const changes = {};
      body.querySelectorAll("[data-key]").forEach(row => {
        const key = row.dataset.key, val = row.querySelector("[data-f]").value.trim(), def = row.dataset.def;
        const had = Object.prototype.hasOwnProperty.call(current, key);
        if (row.dataset.kind === "img"){ if (val !== (current[key] || "")) changes[key] = val || null; }
        else if (val === def || val === ""){ if (had) changes[key] = null; }
        else if (val !== current[key]) changes[key] = val;
      });
      if (!Object.keys(changes).length){ adminToast("Nothing changed."); return; }
      mutate("PATCH", "/api/admin/site-content", { changes }, "Saved — live on the site.", load);
    });
  });

  /* Land on live orders after sign-in, and repaint the sidebar with the new group
     (admin.js may already have drawn it before this file ran). */
  if (document.getElementById("admin-shell-root") && document.getElementById("admin-shell-root").style.display === "block"){
    renderSidebar();
    if (!location.hash || location.hash === "#overview") setAdminView("live-orders");
  }
  const origBoot = bootAdminShell;
  window.bootAdminShell = async function(){
    await origBoot();
    if (!location.hash || location.hash === "#overview") setAdminView("live-orders");
  };
})();
