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
        <button id="lo-refresh" class="adm-btn adm-btn-ghost">Refresh</button>
      </div>
      <div class="panel" data-enter><div id="lo-body" class="text-sm text-[var(--alt-muted)]">Loading…</div></div>`;
    document.getElementById("lo-refresh").addEventListener("click", loadOrders);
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
        <td class="text-xs">${E(o.paymentMethod === "online" ? "Online" : "Cash on delivery")}<br><span class="text-[var(--alt-muted)]">${E(o.paymentStatus)}</span></td>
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
      <p id="lo-msg" class="text-xs mt-4" style="min-height:1em;"></p>`;
    const foot = next.length ? `
      <select id="lo-next" class="adm-input">${next.map(s => `<option value="${E(s)}">${E(LABEL[s])}</option>`).join("")}</select>
      <button id="lo-apply" class="adm-btn adm-btn-primary">Update status</button>` : `<span class="text-xs text-[var(--alt-muted)]">No further status changes.</span>`;
    openDrawer("Order " + shortRef(o.id), body, foot);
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
        <button id="lm-refresh" class="adm-btn adm-btn-ghost">Refresh</button>
      </div>
      <div class="panel" data-enter><div id="lm-body" class="text-sm text-[var(--alt-muted)]">Loading…</div></div>`;
    document.getElementById("lm-refresh").addEventListener("click", VIEW_RENDERERS["live-messages"]);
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
      </div>`).join("");
  };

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
