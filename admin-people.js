/* ================================================================
   ADMIN — MESSAGES, CUSTOMERS, REVIEWS, DISCOUNT CODES
   Each screen reads the same data the old ones did (server, or this browser) but shows it as plain cards and
   one clear action per card.
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined" || typeof AdminOps === "undefined") return;
  const { h, svg, money, trunc, toast, SERVER, api, skeleton, loadProducts, switchEl } = AdminKit;
  const { snapshot, Block, ago, when, initials, last10, blockDialog, openOrder, statusChip, riskPill } = AdminOps;
  const content = document.getElementById("admin-content");
  const REGISTER = (key, title, render) => { VIEW_TITLES[key] = title; VIEW_RENDERERS[key] = render; content.appendChild(h("div", { class: "admin-view", "data-view": key, id: "view-" + key })); };
  const show = el => { el.classList.add("in"); el.querySelectorAll("[data-enter]").forEach(e => e.classList.add("in")); return el; };
  const $ = (sel, root) => (root || document).querySelector(sel);
  const DAY = 86400000;
  const failBox = (msg, retry) => h("div", { class: "aw-card aw-empty" }, h("p", { style: "margin-bottom:12px;" }, msg), h("button", { class: "aw-btn primary", onclick: retry }, "Try again"));
  const chipRow = (items, current, on) => h("div", { class: "chips" }, items.map(([k, label, n]) => h("button", { class: "aw-chip" + (current === k ? " on" : ""), onclick: () => on(k) }, label, n != null ? h("span", { class: "n" }, n) : null)));
  const openWide = (title) => { openDrawer(title, "", " "); $("#adm-drawer").classList.add("adm-drawer-wide"); return { body: $("#adm-drawer-body"), foot: $("#adm-drawer-foot") }; };

  /* ================================================================
     MESSAGES
     ================================================================ */
  async function fetchTickets(){
    if (SERVER){
      const r = await api("GET", "/api/admin/tickets"); if (!r.ok) throw new Error("tickets");
      return (r.data.tickets || []).map(t => ({ id: t.id, name: t.name, email: t.email, subject: t.subject, message: t.message, at: t.created_at, open: t.status !== "closed", linked: !!t.customer_id }));
    }
    const users = typeof Auth !== "undefined" ? Auth.users() : [];
    return (typeof allTickets === "function" ? allTickets() : []).map(t => { const u = users.find(x => x.id === t.userId); return { id: t.id, userId: t.userId, name: u ? (u.firstName + " " + u.lastName).trim() : "Guest", email: u ? u.email : "", subject: t.subject, message: t.message, at: t.at, open: t.status === "Open", linked: !!u, raw: t }; });
  }
  async function setTicket(t, open){
    if (SERVER){ const r = await api("PATCH", "/api/admin/tickets/" + encodeURIComponent(t.id), { status: open ? "open" : "closed" }); if (!r.ok) throw new Error("Couldn't update."); return; }
    const raw = Object.assign({}, t.raw, { userId: t.userId, status: open ? "Open" : "Resolved" }); saveTicket(raw);
  }

  REGISTER("site-messages", "Messages", async function render(){
    const root = $("#view-site-messages"); root.replaceChildren(skeleton(4));
    let all; try { all = await fetchTickets(); } catch (e) { root.replaceChildren(failBox(SERVER ? "Couldn't reach the server." : "Couldn't load messages.", render)); return; }
    const st = render.state || (render.state = { f: "open", q: "" });
    const list = h("div", { class: "ms-list" }), chips = h("div", {});
    const search = h("input", { class: "adm-input", placeholder: "Search messages…", "aria-label": "Search messages" }); search.value = st.q;
    const vis = () => { const q = st.q.trim().toLowerCase(); return all.filter(t => (st.f === "all" || (st.f === "open") === t.open) && (!q || (t.name + t.email + t.subject + t.message).toLowerCase().includes(q))); };
    const paintChips = () => chips.replaceChildren(chipRow([["open", "To answer", all.filter(t => t.open).length], ["done", "Done", all.filter(t => !t.open).length], ["all", "All", all.length]], st.f, k => { st.f = k; paintChips(); draw(); }));
    function draw(){
      const rows = vis();
      list.replaceChildren(...(rows.length ? rows.map(t => h("button", { class: "ms-row" + (t.open ? " open" : ""), onclick: () => detail(t) },
        h("span", { class: "dot" }), h("span", { class: "av" }, initials(t.name)),
        h("span", { class: "tx" }, h("b", {}, t.subject), h("span", {}, trunc(t.message.replace(/\s+/g, " "), 110))),
        h("span", { class: "mt" }, h("span", {}, t.name), h("span", {}, ago(t.at))))) : [h("div", { class: "aw-empty", style: "padding:56px 20px;" }, all.length ? "Nothing here." : "No messages yet. When a customer writes to you through the Contact page it lands here.")]));
    }
    function detail(t){
      const { body, foot } = openWide("Message");
      const reply = t.email ? "mailto:" + t.email + "?subject=" + encodeURIComponent("Re: " + t.subject) : "";
      body.replaceChildren(
        h("div", { class: "dt-top" }, h("span", { class: "aw-sub" }, when(t.at)), h("span", { class: "st " + (t.open ? "new" : "ok") }, t.open ? "To answer" : "Done")),
        h("div", { class: "dt-card" }, h("div", { class: "dt-cust" }, h("span", { class: "av" }, initials(t.name)), h("div", {}, h("b", {}, t.name), h("div", { class: "aw-sub" }, t.email || "no email")))),
        h("div", { class: "bubble" }, h("b", {}, t.subject), h("p", {}, t.message)),
        h("div", { class: "dt-acts" }, reply ? h("a", { class: "aw-btn primary", href: reply }, "Reply by email") : h("span", { class: "aw-sub" }, "No email address was given."),
          h("button", { class: "aw-btn", onclick: async () => { try { await setTicket(t, !t.open); toast(t.open ? "Marked as done." : "Reopened."); closeDrawer(); render(); } catch (e) { toast(e.message); } } }, t.open ? "Mark as done" : "Reopen")));
      foot.replaceChildren(h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Close"));
    }
    search.addEventListener("input", () => { st.q = search.value; draw(); });
    paintChips(); draw();
    root.replaceChildren(show(h("div", { "data-enter": "" }, h("div", { class: "od-tools" }, search, chips), h("div", { class: "aw-card", style: "padding:6px;margin-top:14px;" }, list))));
  });

  /* ================================================================
     CUSTOMERS — built from orders (so guests count too) plus accounts
     ================================================================ */
  const NOTE_KEY = "alt_cust_notes_v2";
  const notes = () => { try { return JSON.parse(localStorage.getItem(NOTE_KEY) || "{}") || {}; } catch (e) { return {}; } };
  const saveNote = (k, v) => { const n = notes(); if (v) n[k] = v; else delete n[k]; try { localStorage.setItem(NOTE_KEY, JSON.stringify(n)); } catch (e) { /* ignore */ } };

  async function buildCustomers(){
    const s = await snapshot(true), map = new Map();
    s.orders.forEach(o => {
      const key = last10(o.phone) || String(o.email || "").toLowerCase() || o.id;
      if (!map.has(key)) map.set(key, { key, name: o.name, phone: o.phone, email: o.email, orders: [], account: false });
      const c = map.get(key); c.orders.push(o); if (!c.account && o.account) c.account = true;
    });
    // accounts that never ordered
    let accounts = [];
    try {
      if (SERVER){ const r = await api("GET", "/api/admin/customers"); accounts = r.ok ? (r.data.customers || []).map(a => ({ name: a.name, email: a.email, phone: "" })) : []; }
      else if (typeof Auth !== "undefined") accounts = Auth.users().map(u => ({ name: (u.firstName + " " + u.lastName).trim(), email: u.email, phone: u.phone || "" }));
    } catch (e) { /* accounts are optional */ }
    accounts.forEach(a => {
      const existing = [...map.values()].find(c => (a.email && String(c.email).toLowerCase() === String(a.email).toLowerCase()) || (a.phone && last10(a.phone) && last10(a.phone) === c.key));
      if (existing) existing.account = true; else map.set("acc:" + a.email, { key: "acc:" + a.email, name: a.name || "Customer", phone: a.phone, email: a.email, orders: [], account: true });
    });
    const rows = [...map.values()].map(c => {
      const real = c.orders.filter(o => !["cancelled", "returned", "refunded"].includes(o.status));
      const sorted = c.orders.slice().sort((a, b) => b.at - a.at);
      const spent = real.reduce((t, o) => t + o.total, 0);
      const risk = Math.max(0, ...c.orders.map(o => (s.fraud.risk.get(o.id) || {}).score || 0));
      return Object.assign(c, { sorted, name: sorted[0] ? sorted[0].name : c.name, phone: sorted[0] ? sorted[0].phone : c.phone, email: sorted[0] ? sorted[0].email : c.email, count: c.orders.length, spent, lastAt: sorted[0] ? sorted[0].at : 0, firstAt: c.orders.length ? Math.min(...c.orders.map(o => o.at)) : 0, risk, blocked: c.orders.some(o => (s.fraud.risk.get(o.id) || {}).blocked), vip: real.length >= 3 || spent >= 50000, bad: c.orders.filter(o => ["cancelled", "returned", "refunded"].includes(o.status)).length });
    });
    return { rows, s };
  }

  REGISTER("site-customers", "Customers", async function render(){
    const root = $("#view-site-customers"); root.replaceChildren(skeleton(4));
    let data; try { data = await buildCustomers(); } catch (e) { root.replaceChildren(failBox(SERVER ? "Couldn't reach the server." : "Couldn't load customers.", render)); return; }
    const { rows, s } = data, st = render.state || (render.state = { f: "all", sort: "spent", q: "" });
    const FILTERS = [["all", "Everyone", () => true], ["repeat", "Repeat buyers", c => c.count >= 2], ["vip", "VIP", c => c.vip], ["flag", "Flagged", c => c.blocked || c.risk >= 60 || c.bad >= 2]];
    const SORTS = { spent: ["Most spent", (a, b) => b.spent - a.spent], orders: ["Most orders", (a, b) => b.count - a.count], recent: ["Latest order", (a, b) => b.lastAt - a.lastAt], name: ["Name A–Z", (a, b) => String(a.name).localeCompare(String(b.name))] };
    const list = h("div", { class: "cu-list" }), chips = h("div", {}), count = h("span", { class: "aw-sub" });
    const search = h("input", { class: "adm-input", placeholder: "Search name, phone or email…", "aria-label": "Search customers" }); search.value = st.q;
    const sort = h("select", { class: "adm-input", "aria-label": "Sort" }, Object.entries(SORTS).map(([k, v]) => h("option", { value: k, selected: k === st.sort }, v[0])));
    const paintChips = () => chips.replaceChildren(chipRow(FILTERS.map(([k, l, f]) => [k, l, rows.filter(f).length]), st.f, k => { st.f = k; paintChips(); draw(); }));
    function draw(){
      const q = st.q.trim().toLowerCase(), f = FILTERS.find(x => x[0] === st.f)[2];
      const out = rows.filter(c => f(c) && (!q || (c.name + c.phone + c.email).toLowerCase().includes(q))).sort(SORTS[st.sort][1]);
      count.textContent = out.length + (out.length === 1 ? " customer" : " customers");
      list.replaceChildren(h("div", { class: "cu-head" }, h("span", {}, "Customer"), h("span", {}, "Orders"), h("span", {}, "Spent"), h("span", {}, "Last order"), h("span", {})),
        ...(out.length ? out.slice(0, 100).map(c => h("button", { class: "cu-row", onclick: () => detail(c) },
          h("span", { class: "c1" }, h("span", { class: "av" }, initials(c.name)), h("span", { class: "tx" }, h("b", {}, c.name), h("span", {}, c.phone || c.email || "—"))),
          h("span", { class: "c2" }, String(c.count)), h("span", { class: "c3" }, money(c.spent)), h("span", { class: "c4" }, c.lastAt ? ago(c.lastAt) : "never"),
          h("span", { class: "c5" }, c.blocked ? h("span", { class: "aw-tag bad" }, "Blocked") : c.risk >= 60 ? h("span", { class: "rk high s" }, "High risk") : c.vip ? h("span", { class: "aw-tag edited" }, "VIP") : c.account ? h("span", { class: "aw-tag" }, "Has account") : null))) : [h("div", { class: "aw-empty", style: "padding:56px 20px;" }, rows.length ? "No customers match." : "No customers yet. Everyone who orders appears here.")]));
    }
    function detail(c){
      const { body, foot } = openWide(c.name);
      const avg = c.count ? c.spent / Math.max(1, c.orders.filter(o => !["cancelled", "returned", "refunded"].includes(o.status)).length) : 0;
      const note = h("textarea", { class: "field-input", rows: "3", placeholder: "Private note — only you see this (kept in this browser)" }); note.value = notes()[c.key] || "";
      note.addEventListener("change", () => { saveNote(c.key, note.value.trim()); toast("Note saved."); });
      const tel = c.phone ? "tel:" + String(c.phone).replace(/[^\d+]/g, "") : "", wa = c.phone ? "https://wa.me/880" + last10(c.phone) : "";
      body.replaceChildren(
        h("div", { class: "dt-card" }, h("div", { class: "dt-cust" }, h("span", { class: "av lg" }, initials(c.name)), h("div", {}, h("b", { style: "font-size:17px;" }, c.name), h("div", { class: "aw-sub" }, [c.phone, c.email].filter(Boolean).join(" · ") || "no contact details"))),
          h("div", { class: "dt-links" }, tel ? h("a", { class: "aw-btn small", href: tel }, "Call") : null, wa ? h("a", { class: "aw-btn small", href: wa, target: "_blank", rel: "noopener" }, "WhatsApp") : null, c.email ? h("a", { class: "aw-btn small", href: "mailto:" + c.email }, "Email") : null)),
        h("div", { class: "fs-stats", style: "grid-template-columns:repeat(3,1fr);" },
          h("div", { class: "fs-stat" }, h("span", { class: "lbl" }, "Orders"), h("span", { class: "big" }, String(c.count))), h("div", { class: "fs-stat" }, h("span", { class: "lbl" }, "Spent"), h("span", { class: "big m" }, money(c.spent))), h("div", { class: "fs-stat" }, h("span", { class: "lbl" }, "Average"), h("span", { class: "big m" }, money(avg)))),
        h("div", { class: "dt-card" }, h("div", { class: "dt-h" }, "Order history"), c.sorted.length ? c.sorted.map(o => h("button", { class: "mini-o", onclick: () => { closeDrawer(); setTimeout(() => openOrder(o, s, () => render()), 350); } }, h("span", { class: "tx" }, h("b", {}, o.ref), h("span", {}, when(o.at))), statusChip(o.status), riskPill(s.fraud.risk.get(o.id), true), h("span", { class: "amt" }, money(o.total)))) : h("p", { class: "aw-sub" }, "No orders yet.")),
        h("div", { class: "dt-card" }, h("div", { class: "dt-h" }, "Note"), note));
      foot.replaceChildren(h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Close"),
        c.sorted[0] && !c.blocked ? h("button", { class: "adm-btn adm-btn-ghost", style: "color:var(--alt-bad);", onclick: () => blockDialog(c.sorted[0], () => { closeDrawer(); render(); }) }, "Block…") : h("span", { style: "flex:1;" }));
    }
    search.addEventListener("input", () => { st.q = search.value; draw(); }); sort.addEventListener("change", () => { st.sort = sort.value; draw(); });
    paintChips(); draw();
    root.replaceChildren(show(h("div", { "data-enter": "" }, h("div", { class: "od-tools" }, search, sort, h("div", { class: "grow" }), count), h("div", { class: "od-tools", style: "margin-top:10px;" }, chips),
      h("div", { class: "aw-card", style: "padding:6px;margin-top:14px;" }, list))));
  });

  /* ================================================================
     REVIEWS
     ================================================================ */
  async function fetchReviews(){
    if (SERVER){
      const prods = new Map((await loadProducts().catch(() => [])).map(p => [String(p.id), p]));
      const parts = await Promise.all(["pending", "approved", "rejected"].map(x => api("GET", "/api/admin/reviews?status=" + x)));
      if (parts.some(p => !p.ok)) throw new Error("reviews");
      return parts.flatMap(p => p.data.reviews || []).map(r => { const p = prods.get(String(r.productId)); return { id: r.id, product: p ? p.name : "Product #" + r.productId, img: p ? p.img : "", author: r.author, rating: r.rating, text: r.text, at: r.at || r.createdAt, status: r.status, reply: r.reply || "", pinned: !!r.pinned }; });
    }
    const prods = new Map((await loadProducts().catch(() => [])).map(p => [String(p.id), p]));
    return allReviews().map(r => { const p = prods.get(String(r.productId)); return { id: r.id, product: r.productName, img: p ? p.img : "", author: r.author, rating: r.rating, text: r.text, at: r.at, status: r.status, reply: r.reply || "", pinned: !!r.pinned }; });
  }
  async function patchReview(r, patch){
    if (SERVER){ const res = await api("PATCH", "/api/admin/reviews/" + encodeURIComponent(r.id), Object.assign({ status: r.status === "pending" ? "approved" : r.status }, patch)); if (!res.ok) throw new Error((res.data && res.data.error) || "Couldn't update."); return; }
    const list = allReviews(), x = list.find(y => y.id === r.id); if (!x) throw new Error("Review not found.");
    Object.assign(x, patch); saveReviews(list);
  }
  REGISTER("site-reviews", "Reviews", async function render(){
    const root = $("#view-site-reviews"); root.replaceChildren(skeleton(3));
    let all; try { all = await fetchReviews(); } catch (e) { root.replaceChildren(failBox(SERVER ? "Couldn't reach the server." : "Couldn't load reviews.", render)); return; }
    all.sort((a, b) => b.at - a.at);
    const st = render.state || (render.state = { f: all.some(r => r.status === "pending") ? "pending" : "approved" });
    const list = h("div", { class: "rv-list" }), chips = h("div", {});
    const paintChips = () => chips.replaceChildren(chipRow([["pending", "Waiting for you", all.filter(r => r.status === "pending").length], ["approved", "Published", all.filter(r => r.status === "approved").length], ["rejected", "Hidden", all.filter(r => r.status === "rejected").length], ["all", "All", all.length]], st.f, k => { st.f = k; paintChips(); draw(); }));
    const act = (r, patch, msg) => async () => { try { await patchReview(r, patch); toast(msg); render(); } catch (e) { toast(e.message); } };
    function card(r){
      const reply = h("textarea", { class: "field-input", rows: "2", placeholder: "Write a public reply…" }); reply.value = r.reply;
      const box = h("div", { class: "rv-reply", hidden: true }, reply, h("div", { class: "dt-acts", style: "margin-top:8px;" }, h("button", { class: "aw-btn small primary", onclick: act(r, { reply: reply.value.trim() }, "Reply saved.") }, "Save reply")));
      box.querySelector("button").onclick = () => act(r, { reply: reply.value.trim() }, "Reply saved.")();
      return h("div", { class: "rv" },
        h("div", { class: "hd" }, r.img ? h("img", { src: window.thumb ? window.thumb(r.img, 100) : r.img, alt: "" }) : h("div", { class: "ph" }), h("div", { class: "who" }, h("b", {}, r.product), h("span", {}, r.author + " · " + ago(r.at))),
          h("div", { class: "stars", "aria-label": r.rating + " of 5 stars" }, "★".repeat(r.rating) + "☆".repeat(5 - r.rating)), h("span", { class: "st " + (r.status === "approved" ? "ok" : r.status === "rejected" ? "bad" : "new") }, r.status === "approved" ? "Published" : r.status === "rejected" ? "Hidden" : "Waiting")),
        h("p", { class: "tx" }, r.text), r.reply ? h("div", { class: "rep" }, h("b", {}, "Your reply"), r.reply) : null,
        h("div", { class: "dt-acts" },
          r.status !== "approved" ? h("button", { class: "aw-btn small primary", onclick: act(r, { status: "approved" }, "Published on the product page.") }, "Publish") : null,
          r.status !== "rejected" ? h("button", { class: "aw-btn small", onclick: act(r, { status: "rejected" }, "Hidden.") }, "Hide") : null,
          r.status === "approved" ? h("button", { class: "aw-btn small", onclick: act(r, { pinned: !r.pinned }, r.pinned ? "Unpinned." : "Pinned to the top.") }, r.pinned ? "Unpin" : "Pin to top") : null,
          h("button", { class: "aw-btn small", onclick: () => { box.hidden = !box.hidden; if (!box.hidden) reply.focus(); } }, r.reply ? "Edit reply" : "Reply")), box);
    }
    function draw(){ const rows = all.filter(r => st.f === "all" || r.status === st.f); list.replaceChildren(...(rows.length ? rows.map(card) : [h("div", { class: "aw-empty", style: "padding:56px 20px;" }, all.length ? "Nothing here." : "No reviews yet. Customers can review a product after it has been delivered to them.")])); }
    paintChips(); draw();
    root.replaceChildren(show(h("div", { "data-enter": "" }, chips, h("div", { style: "margin-top:14px;" }, list))));
  });

  /* ================================================================
     DISCOUNT CODES
     ================================================================ */
  async function fetchCoupons(){
    if (SERVER){ const r = await api("GET", "/api/admin/coupons"); if (!r.ok) throw new Error("coupons"); return (r.data.coupons || []).map(c => ({ code: c.code, type: c.type, value: c.value, min: c.minPurchase || 0, max: c.maxDiscount, limit: c.usageLimit, used: c.usedCount || 0, expiry: c.expiry, active: !!c.enabled, reward: !!c.customerId })); }
    return (typeof allCoupons === "function" ? allCoupons() : []).map(c => ({ code: c.code, type: c.type, value: c.value, min: c.minPurchase || 0, max: null, limit: c.usageLimit, used: c.usedCount || 0, expiry: c.expiry, active: !!c.active, reward: !!c.customerId }));
  }
  const describe = c => (c.type === "percentage" ? c.value + "% off" : c.type === "fixed" ? money(c.value) + " off" : "Free delivery") + (c.min ? " · orders over " + money(c.min) : "");
  function couponState(c){ if (c.expiry && c.expiry < Date.now()) return ["Expired", "bad"]; if (c.limit && c.used >= c.limit) return ["All used", "bad"]; return c.active ? ["Active", "ok"] : ["Switched off", ""]; }

  REGISTER("site-coupons", "Discount codes", async function render(){
    const root = $("#view-site-coupons"); root.replaceChildren(skeleton(3));
    let all; try { all = await fetchCoupons(); } catch (e) { root.replaceChildren(failBox(SERVER ? "Couldn't reach the server." : "Couldn't load codes.", render)); return; }
    const st = render.state || (render.state = { f: "active" });
    const grid = h("div", { class: "cp-grid" }), chips = h("div", {});
    const live = c => couponState(c)[0] === "Active";
    const paintChips = () => chips.replaceChildren(chipRow([["active", "Working", all.filter(live).length], ["off", "Not working", all.filter(c => !live(c)).length], ["all", "All", all.length]], st.f, k => { st.f = k; paintChips(); draw(); }));
    async function toggle(c, on){
      try {
        if (SERVER){ if (on) { toast("Server codes can't be switched back on — create a new one."); render(); return; } const r = await api("PATCH", "/api/admin/coupons/" + encodeURIComponent(c.code), { enabled: false }); if (!r.ok) throw new Error("Couldn't switch it off."); }
        else { const list = allCoupons(), x = list.find(y => y.code === c.code); if (x){ x.active = on; saveCoupons(list); } }
        toast(on ? "Code switched on." : "Code switched off."); render();
      } catch (e) { toast(e.message); render(); }
    }
    function card(c){
      const [label, cls] = couponState(c), pct = c.limit ? Math.min(100, Math.round(c.used / c.limit * 100)) : 0;
      return h("div", { class: "cp" + (live(c) ? "" : " off") },
        h("div", { class: "top" }, h("span", { class: "code" }, c.code), h("span", { class: "st " + cls }, label)),
        h("div", { class: "ds" }, describe(c)),
        h("div", { class: "us" }, h("div", { class: "bar" }, h("i", { style: "width:" + (c.limit ? pct : (c.used ? 100 : 0)) + "%;" })), h("span", {}, c.used + (c.limit ? " of " + c.limit : "") + " used")),
        h("div", { class: "ft" }, h("span", {}, c.expiry ? "Until " + new Date(c.expiry).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "No end date"), c.reward ? h("span", { class: "aw-tag edited" }, "Reward") : null,
          h("span", { style: "margin-left:auto;" }, (SERVER && !c.active) ? null : switchEl("", c.active, on => toggle(c, on))),
          !SERVER ? h("button", { class: "aw-btn small danger", "aria-label": "Delete code", onclick: () => confirmAction({ title: "Delete " + c.code + "?", body: "Customers can no longer use it.", confirmLabel: "Delete", danger: true, onConfirm: () => { saveCoupons(allCoupons().filter(x => x.code !== c.code)); toast("Deleted."); render(); } }) }, "Delete") : null));
    }
    function draw(){ const rows = all.filter(c => st.f === "all" || (st.f === "active") === live(c)); grid.replaceChildren(...(rows.length ? rows.map(card) : [h("div", { class: "aw-card aw-empty", style: "grid-column:1/-1;padding:48px 20px;" }, all.length ? "Nothing here." : "No codes yet. Make one — customers type it at checkout to get a discount.")])); }

    function create(preset){
      const { body, foot } = openWide("New discount code");
      const p = Object.assign({ code: "", type: "percentage", value: 10, min: 0, limit: "", expiry: "" }, preset || {});
      const msg = h("p", { class: "aw-hint", role: "alert", style: "color:var(--alt-bad);min-height:1.2em;" });
      const code = h("input", { class: "field-input", placeholder: "e.g. EID15", maxlength: "30", style: "text-transform:uppercase;font-family:'JetBrains Mono',monospace;" }); code.value = p.code;
      const gen = h("button", { type: "button", class: "aw-btn small", onclick: () => { code.value = "ALT" + Math.random().toString(36).slice(2, 6).toUpperCase(); } }, "Make one for me");
      let type = p.type;
      const value = h("input", { class: "field-input", type: "number", min: "0", step: "1" }); value.value = p.value;
      const valueBox = h("div", { class: "aw-field" }, h("label", {}, h("span", {}, "How much"), h("small", { class: "aw-sub" }, "")), value);
      const seg = h("div", { class: "seg" });
      const TYPES = [["percentage", "% off"], ["fixed", "৳ off"], ["free-shipping", "Free delivery"]];
      const paintType = () => { seg.replaceChildren(...TYPES.map(([k, l]) => h("button", { type: "button", class: type === k ? "on" : "", onclick: () => { type = k; paintType(); } }, l))); valueBox.style.display = type === "free-shipping" ? "none" : ""; valueBox.querySelector("small").textContent = type === "percentage" ? "percent, e.g. 10" : "taka"; };
      const min = h("input", { class: "field-input", type: "number", min: "0" }); min.value = p.min || "";
      const limit = h("input", { class: "field-input", type: "number", min: "1", placeholder: "No limit" }); limit.value = p.limit;
      const expiry = h("input", { class: "field-input", type: "date" }); expiry.value = p.expiry;
      const PRESETS = [["10% off first order", { code: "WELCOME10", type: "percentage", value: 10 }], ["৳200 off", { code: "SAVE200", type: "fixed", value: 200, min: 2000 }], ["Free delivery", { code: "FREESHIP", type: "free-shipping", value: 0 }]];
      paintType();
      body.replaceChildren(
        h("p", { class: "aw-sub", style: "margin-bottom:12px;" }, "Start from an idea, or fill it in yourself."),
        h("div", { class: "aw-chips", style: "margin-bottom:20px;" }, PRESETS.map(([l, v]) => h("button", { type: "button", class: "aw-chip", onclick: () => { code.value = v.code; type = v.type; value.value = v.value; min.value = v.min || ""; paintType(); } }, l))),
        h("div", { class: "aw-field" }, h("label", {}, h("span", {}, "Code customers type"), gen), code),
        h("div", { class: "aw-field" }, h("label", {}, "What it gives"), seg), valueBox,
        h("div", { style: "display:grid;grid-template-columns:1fr 1fr;gap:12px;" }, h("div", { class: "aw-field" }, h("label", {}, "Only for orders over (৳)"), min), h("div", { class: "aw-field" }, h("label", {}, "Use it at most (times)"), limit)),
        h("div", { class: "aw-field" }, h("label", {}, "Stops working on"), expiry, h("p", { class: "aw-hint" }, "Leave empty for no end date.")), msg);
      const save = h("button", { class: "adm-btn adm-btn-primary flex-1" }, "Create code");
      foot.replaceChildren(h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Cancel"), save);
      save.addEventListener("click", async () => {
        const c = code.value.trim().toUpperCase(); msg.textContent = "";
        if (!/^[A-Z0-9_-]{3,30}$/.test(c)) return void (msg.textContent = "The code needs 3–30 letters or numbers.");
        if (type !== "free-shipping" && !(Number(value.value) > 0)) return void (msg.textContent = "Enter how much the code gives.");
        if (type === "percentage" && Number(value.value) > 100) return void (msg.textContent = "A percentage can't be more than 100.");
        if (all.some(x => x.code === c)) return void (msg.textContent = "You already have a code called " + c + ".");
        const exp = expiry.value ? new Date(expiry.value + "T23:59:59").getTime() : null;
        save.disabled = true;
        try {
          if (SERVER){ const r = await api("POST", "/api/admin/coupons", { code: c, type, value: type === "free-shipping" ? undefined : Number(value.value), minPurchase: Number(min.value) || 0, usageLimit: limit.value ? Number(limit.value) : undefined, expiry: exp || undefined }); if (!r.ok) throw new Error((r.data && r.data.error) || "The server didn't accept that."); }
          else { const list = allCoupons(); list.push({ code: c, type, value: type === "free-shipping" ? 0 : Number(value.value), minPurchase: Number(min.value) || 0, usageLimit: limit.value ? Number(limit.value) : null, expiry: exp, usedCount: 0, active: true }); saveCoupons(list); }
          closeDrawer(); toast("Code created."); render();
        } catch (e) { msg.textContent = e.message; save.disabled = false; }
      });
    }
    paintChips(); draw();
    root.replaceChildren(show(h("div", { "data-enter": "" }, h("div", { class: "od-tools" }, chips, h("div", { class: "grow" }), h("button", { class: "aw-btn primary", onclick: () => create() }, "+ New code")), h("div", { style: "margin-top:16px;" }, grid))));
  });
})();
