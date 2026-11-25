/* ================================================================
   ADMIN — ORDERS and FRAUD SHIELD
   One normalised order model for both modes (server, or this browser only), a fraud engine that scores every
   order from what it can see (IP address, phone, name, e-mail, address, history), a block list, and the two screens.
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined") return;
  const { h, svg, money, trunc, toast, SERVER, api, skeleton, loadProducts } = AdminKit;
  const content = document.getElementById("admin-content");
  const REGISTER = (key, title, render) => { VIEW_TITLES[key] = title; VIEW_RENDERERS[key] = render; content.appendChild(h("div", { class: "admin-view", "data-view": key, id: "view-" + key })); };
  const show = el => { el.classList.add("in"); el.querySelectorAll("[data-enter]").forEach(e => e.classList.add("in")); return el; };
  const $ = (sel, root) => (root || document).querySelector(sel);
  const DAY = 86400000;

  // detail panels are wide; every other drawer keeps its normal width
  const baseOpenDrawer = window.openDrawer;
  window.openDrawer = function(){ const d = document.getElementById("adm-drawer"); if (d) d.classList.remove("adm-drawer-wide"); return baseOpenDrawer.apply(this, arguments); };

  /* ---------------- little helpers ---------------- */
  const when = ms => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const ago = ms => { const m = Math.max(0, Math.floor((Date.now() - ms) / 60000)); return m < 1 ? "just now" : m < 60 ? m + "m ago" : m < 1440 ? Math.floor(m / 60) + "h ago" : Math.floor(m / 1440) + "d ago"; };
  const last10 = p => String(p || "").replace(/\D/g, "").slice(-10);
  const validPhone = p => { let d = String(p || "").replace(/\D/g, ""); if (d.startsWith("880")) d = d.slice(3); if (d.startsWith("0")) d = d.slice(1); return /^1[3-9]\d{8}$/.test(d); };
  const normText = s => String(s || "").toLowerCase().replace(/[^a-z0-9ঀ-৿]+/g, "");
  const initials = n => String(n || "?").trim().charAt(0).toUpperCase() || "?";
  const STATUS = { pending: ["New", "new"], confirmed: ["Confirmed", "ok"], packed: ["Packed", "go"], shipped: ["Shipped", "go"], "out-for-delivery": ["On the way", "go"], delivered: ["Delivered", "ok"], cancelled: ["Cancelled", "bad"], returned: ["Returned", "bad"], refunded: ["Refunded", "bad"], processing: ["Processing", "go"] };
  const NEXT = { pending: ["confirmed", "cancelled"], confirmed: ["packed", "cancelled"], packed: ["shipped", "cancelled"], shipped: ["out-for-delivery"], "out-for-delivery": ["delivered"], delivered: ["returned"] };
  const STEPS = ["pending", "confirmed", "packed", "shipped", "out-for-delivery", "delivered"];
  const ACTION = { confirmed: "Confirm this order", packed: "Mark as packed", shipped: "Mark as shipped", "out-for-delivery": "Out for delivery", delivered: "Mark as delivered", returned: "Mark as returned" };
  const statusChip = s => { const st = STATUS[s] || [s, ""]; return h("span", { class: "st " + st[1] }, st[0]); };
  const PAY = { cod: "Cash on delivery", online: "Online payment", bkash: "bKash", nagad: "Nagad", rocket: "Rocket" };
  const payLabel = m => { const k = String(m || "").toLowerCase(); if (PAY[k]) return PAY[k]; if (k.includes("cash")) return PAY.cod; if (k.includes("bkash")) return PAY.bkash; if (k.includes("nagad")) return PAY.nagad; if (k.includes("rocket")) return PAY.rocket; if (k.includes("online")) return PAY.online; return m || "—"; };

  /* ---------------- block list (server, or this browser) ---------------- */
  const Block = {
    async list(){
      if (SERVER){ const r = await api("GET", "/api/admin/blocklist").catch(() => null); return r && r.ok ? r.data.blocked : []; }
      return localBlocklist();
    },
    async add(kind, value, reason){
      if (SERVER){ const r = await api("POST", "/api/admin/blocklist", { kind, value, reason }); if (!r.ok) throw new Error((r.data && r.data.error) || "Couldn't block that."); return; }
      const key = blockValueKey(kind, value); if (!key) throw new Error("That value is empty.");
      const list = localBlocklist().filter(b => !(b.kind === kind && b.value === key));
      list.unshift({ kind, value: key, reason: reason || "", createdAt: Date.now() });
      localStorage.setItem(LOCAL_BLOCKLIST_KEY, JSON.stringify(list));
    },
    async remove(kind, value){
      if (SERVER){ const r = await api("POST", "/api/admin/blocklist/remove", { kind, value }); if (!r.ok) throw new Error("Couldn't unblock that."); return; }
      const key = blockValueKey(kind, value);
      localStorage.setItem(LOCAL_BLOCKLIST_KEY, JSON.stringify(localBlocklist().filter(b => !(b.kind === kind && b.value === key))));
    },
  };
  const OK_KEY = "alt_fraud_ok_v1";   // orders the owner marked "looks fine" (this browser)
  const okSet = () => { try { return new Set(JSON.parse(localStorage.getItem(OK_KEY) || "[]")); } catch (e) { return new Set(); } };
  const markOk = id => { const s = okSet(); s.add(id); try { localStorage.setItem(OK_KEY, JSON.stringify([...s].slice(-500))); } catch (e) { /* ignore */ } };

  /* ---------------- orders in one shape ---------------- */
  const addr = a => a ? [a.street, a.apartment, a.area, a.upazila, a.district, a.division, a.postal].filter(Boolean).join(", ") : "";
  function fromServer(o, products){
    const c = o.customer || {}, a = o.shippingAddress || {}, minor = n => (Number(n) || 0) / 100;
    return { id: o.id, ref: "ALT-" + String(o.id).slice(0, 8).toUpperCase(), at: o.createdAt, status: o.status, name: c.name || "Customer", phone: c.phone || "", email: c.email || "", address: addr(a), district: a.district || "",
      items: (o.items || []).map(i => { const p = products.get(Number(i.productId)); return { name: i.name, qty: i.qty, unit: minor(i.unitMinor), color: i.color, size: i.size, img: p && p.img ? p.img : "" }; }),
      subtotal: minor(o.subtotal), discount: minor(o.discount), shipping: minor(o.shipping), tax: minor(o.tax), total: Number(o.total) || 0, pay: o.paymentMethod, paid: o.paymentStatus === "paid", payStatus: o.paymentStatus,
      wallet: o.wallet || null, coupon: o.couponCode || "", notes: o.notes || "", ip: o.clientIp || "", account: o.customerId || "", delivery: o.deliveryMethod, raw: o };
  }
  function fromLocal(o){
    const c = o.customer || {};
    return { id: o.id, ref: o.id, at: o.placedAt, status: o.status, name: typeof customerNameForOrder === "function" ? customerNameForOrder(o) : (c.name || "Customer"), phone: c.phone || "", email: c.email || "", address: addr(o.shippingAddress), district: (o.shippingAddress || {}).district || "",
      items: (o.items || []).map(i => ({ name: i.name, qty: i.qty, unit: i.unitPrice, color: i.color, size: i.size, img: i.img || "" })),
      subtotal: o.subtotal || 0, discount: o.discount || 0, shipping: o.shipping || 0, tax: o.tax || 0, total: typeof orderAmount === "function" ? orderAmount(o) : (o.total || 0), pay: o.paymentMethod, paid: /^paid$/i.test(o.paymentStatus || ""), payStatus: o.paymentStatus,
      pv: o.paymentVerification && o.paymentVerification.status === "pending" ? o.paymentVerification : null, coupon: o.couponCode || "", notes: o.notes || "", ip: "", account: o.userId && o.userId !== "guest" ? o.userId : "", delivery: o.deliveryMethod, timeline: o.timeline, raw: o };
  }
  async function fetchOrders(){
    if (SERVER){
      const prods = new Map((await loadProducts().catch(() => [])).map(p => [Number(p.id), p]));
      let all = [];
      for (let off = 0; off < 500; off += 100){
        const r = await api("GET", "/api/admin/orders?offset=" + off); if (!r.ok) throw new Error("Couldn't load orders.");
        const part = r.data.orders || []; all = all.concat(part); if (part.length < 100) break;
      }
      return all.map(o => fromServer(o, prods));
    }
    const real = typeof hasAnyRealOrders === "function" && hasAnyRealOrders();
    return (typeof allOrders === "function" ? allOrders() : []).filter(o => !real || !o.demo).map(fromLocal);
  }

  /* ================================================================
     FRAUD ENGINE
     Every order gets a score from 0 to 100 and the reasons behind it. Nothing is ever blocked automatically:
     the owner decides. Rules that need an IP address switch on by themselves when the live server provides one.
     ================================================================ */
  const THROWAWAY = ["mailinator.com", "tempmail.com", "temp-mail.org", "guerrillamail.com", "10minutemail.com", "yopmail.com", "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc", "fakeinbox.com"];
  function nameLooksMadeUp(name){
    const n = String(name || "").trim().toLowerCase();
    if (/[^\u0000-\u007f]/.test(n)) return false;                       // Bangla script etc: don't judge
    if (n.length < 3 || /\d/.test(n) || /(.)\1{2,}/.test(n)) return true;
    if (/^(test|asdf|qwer|abc|xxx|aaa|fake|demo|name|user|none|null|nothing|hello|admin)/.test(n)) return true;
    return n.split(/\s+/).some(t => t.length >= 3 && !/[aeiouy]/.test(t));
  }
  function analyze(orders, blocked){
    const bl = new Set((blocked || []).map(b => b.kind + ":" + b.value));
    const isBlockedOrder = o => (o.ip && bl.has("ip:" + String(o.ip).toLowerCase())) || (o.phone && bl.has("phone:" + last10(o.phone))) || (o.email && bl.has("email:" + String(o.email).toLowerCase()));
    const keyOf = { ip: o => o.ip ? String(o.ip).toLowerCase() : "", phone: o => last10(o.phone), email: o => String(o.email || "").toLowerCase(), address: o => { const k = normText(o.address); return k.length >= 8 ? k : ""; } };
    const index = {};
    Object.keys(keyOf).forEach(kind => { const m = new Map(); orders.forEach(o => { const k = keyOf[kind](o); if (!k) return; if (!m.has(k)) m.set(k, []); m.get(k).push(o); }); index[kind] = m; });
    const result = new Map();
    orders.forEach(o => {
      const reasons = [], add = (pts, text) => reasons.push({ pts, text });
      if (isBlockedOrder(o)) add(100, "On your block list");
      const ipOrders = o.ip ? (index.ip.get(keyOf.ip(o)) || []) : [], near = ipOrders.filter(x => Math.abs(x.at - o.at) <= DAY);
      if (near.length >= 6) add(55, near.length + " orders from the same IP address within a day");
      else if (near.length >= 3) add(35, near.length + " orders from the same IP address within a day");
      const ipPhones = new Set(ipOrders.filter(x => Math.abs(x.at - o.at) <= 7 * DAY).map(x => last10(x.phone)).filter(Boolean));
      if (ipPhones.size >= 3) add(30, "The same IP address used " + ipPhones.size + " different phone numbers");
      const samePhone = index.phone.get(keyOf.phone(o)) || [];
      const phoneNames = new Set(samePhone.map(x => normText(x.name)).filter(Boolean));
      if (phoneNames.size >= 2) add(25, "The same phone number used " + phoneNames.size + " different names");
      const sameAddr = keyOf.address(o) ? (index.address.get(keyOf.address(o)) || []) : [];
      const addrPhones = new Set(sameAddr.map(x => last10(x.phone)).filter(Boolean));
      if (addrPhones.size >= 3) add(25, "The same address used " + addrPhones.size + " different phone numbers");
      const rapid = orders.some(x => x !== o && Math.abs(x.at - o.at) < 5 * 60000 && ((o.ip && x.ip === o.ip) || (keyOf.phone(o) && keyOf.phone(x) === keyOf.phone(o))));
      if (rapid) add(15, "Another order from the same source within 5 minutes");
      if (!validPhone(o.phone)) add(30, "The phone number doesn't look like a real Bangladesh mobile");
      const dom = String(o.email || "").split("@")[1];
      if (dom && THROWAWAY.includes(dom.toLowerCase())) add(20, "Throw-away email address");
      if (nameLooksMadeUp(o.name)) add(25, "The name looks made up");
      const street = String((o.address || "").split(",")[0] || "").trim();
      if (o.address && (street.length < 5 || !/[a-zঀ-৿]/i.test(street))) add(15, "The street address is too short or looks like filler");
      const before = x => x.at < o.at && ["cancelled", "returned", "refunded"].includes(x.status);
      const bad = new Set([].concat(samePhone.filter(before), (index.email.get(keyOf.email(o)) || []).filter(before), ipOrders.filter(before)));
      if (bad.size >= 2) add(25, bad.size + " earlier orders from this contact were cancelled or returned");
      if (o.pay === "cod" && o.total >= 15000 && samePhone.filter(x => x.at < o.at).length === 0) add(10, "Large cash-on-delivery order from a first-time buyer");
      const score = Math.min(100, reasons.reduce((s, r) => s + r.pts, 0));
      result.set(o.id, { score, level: score >= 60 ? "high" : score >= 30 ? "medium" : "low", reasons: reasons.sort((a, b) => b.pts - a.pts), blocked: !!isBlockedOrder(o) });
    });
    // repeat senders by IP / phone / email / address
    const groups = {};
    Object.keys(index).forEach(kind => {
      groups[kind] = [...index[kind].entries()].map(([key, list]) => {
        const sorted = list.slice().sort((a, b) => b.at - a.at);
        const bad = list.filter(x => ["cancelled", "returned", "refunded"].includes(x.status)).length;
        return { kind, key, label: kind === "address" ? sorted[0].address : key === "" ? "" : (kind === "phone" ? sorted[0].phone : kind === "email" ? sorted[0].email : sorted[0].ip), orders: sorted, count: list.length,
          names: new Set(list.map(x => normText(x.name))).size, phones: new Set(list.map(x => last10(x.phone))).size, bad, total: list.reduce((s, x) => s + x.total, 0), lastAt: sorted[0].at,
          risk: Math.max(...list.map(x => (result.get(x.id) || {}).score || 0)), blocked: kind !== "address" && bl.has(kind + ":" + key) };
      }).filter(g => g.count >= 2 || g.blocked).sort((a, b) => b.count - a.count || b.risk - a.risk);
    });
    return { risk: result, groups, blocked, isBlockedOrder, hasIp: orders.some(o => o.ip) };
  }

  /* snapshot: orders + analysis, shared by every screen for a few seconds */
  let snap = null, snapAt = 0, snapP = null;
  async function snapshot(force){
    if (!force && snap && Date.now() - snapAt < 8000) return snap;
    if (snapP) return snapP;
    snapP = (async () => {
      try { const [orders, blocked] = await Promise.all([fetchOrders(), Block.list()]); snap = { orders, blocked, fraud: analyze(orders, blocked) }; snapAt = Date.now(); return snap; }
      finally { snapP = null; }
    })();
    return snapP;
  }
  const attention = s => { const ok = okSet(); return s.orders.filter(o => { const r = s.fraud.risk.get(o.id); return r && r.level !== "low" && !ok.has(o.id) && !["cancelled", "returned", "refunded"].includes(o.status) && !(r.blocked && o.status === "cancelled"); }); };

  /* ---------------- order actions ---------------- */
  async function setStatus(o, status){
    if (SERVER){ const r = await api("PATCH", "/api/admin/orders/" + encodeURIComponent(o.id) + "/status", { status }); if (!r.ok) throw new Error((r.data && r.data.error) || "That change isn't allowed right now."); }
    else {
      const full = typeof getOrderById === "function" ? getOrderById(o.id) : null; if (!full) throw new Error("Order not found.");
      advanceOrderStatus(full, status);
    }
    snap = null;
  }
  function riskPill(r, small){
    if (!r || r.level === "low") return null;
    return h("span", { class: "rk " + r.level + (small ? " s" : ""), title: r.reasons.map(x => x.text).join("\n") }, svg('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>', 12), r.level === "high" ? "High risk" : "Check");
  }

  /* ================================================================
     BLOCK DIALOG — one decision: what to block, and whether to cancel the order too
     ================================================================ */
  function blockDialog(o, done){
    const opts = [];
    if (o.ip) opts.push(["ip", "IP address", o.ip]);
    if (o.phone) opts.push(["phone", "Phone number", o.phone]);
    if (o.email) opts.push(["email", "Email address", o.email]);
    const picked = new Set(opts.filter(x => x[0] !== "email").map(x => x[0]));
    const reason = h("input", { class: "field-input", placeholder: "Reason (only you see this) — e.g. fake orders" });
    const cancelIt = ["pending", "confirmed", "packed"].includes(o.status);
    let alsoCancel = cancelIt;
    const msg = h("p", { class: "aw-hint", style: "color:var(--alt-bad);min-height:1.2em;" });
    const go = h("button", { class: "aw-btn primary", onclick: async () => {
      if (!picked.size) { msg.textContent = "Tick at least one thing to block."; return; }
      go.disabled = true;
      try {
        for (const k of picked){ const v = opts.find(x => x[0] === k)[2]; await Block.add(k, v, reason.value.trim()); }
        if (alsoCancel) { try { await setStatus(o, "cancelled"); } catch (e) { toast(e.message); } }
        snap = null; close(); toast("Blocked. They can't place new orders now."); done && done();
      } catch (e) { msg.textContent = e.message; go.disabled = false; }
    } }, "Block");
    const back = h("div", { class: "pp-back", onclick: e => { if (e.target === back) close(); } },
      h("div", { class: "pp", style: "max-width:480px;", role: "dialog", "aria-modal": "true" },
        h("header", {}, h("div", { class: "aw-h" }, "Block this customer?"), h("p", { class: "aw-sub", style: "margin-top:6px;" }, "New orders from the things you tick will be refused. Old orders stay as they are.")),
        h("div", { class: "list", style: "padding:6px 22px 14px;" },
          ...opts.map(([kind, label, val]) => h("label", { class: "bk-row" }, h("input", { type: "checkbox", checked: picked.has(kind), onchange: e => { e.target.checked ? picked.add(kind) : picked.delete(kind); } }), h("span", { class: "tx" }, h("b", {}, label), h("span", {}, val)))),
          o.ip ? h("p", { class: "aw-hint" }, "Careful: people on the same mobile network or Wi-Fi can share one IP address. Block an IP only when it is clearly one person.") : null,
          !o.ip ? h("p", { class: "aw-hint" }, "No IP address is known for this order" + (SERVER ? "." : " — IP addresses only exist once the website runs with its server.")) : null,
          cancelIt ? h("label", { class: "bk-row", style: "margin-top:8px;" }, h("input", { type: "checkbox", checked: true, onchange: e => { alsoCancel = e.target.checked; } }), h("span", { class: "tx" }, h("b", {}, "Also cancel this order"), h("span", {}, "Stock goes back on the shelf."))) : null,
          h("div", { style: "margin-top:12px;" }, reason), msg),
        h("footer", {}, h("span", { style: "flex:1;" }), h("button", { class: "aw-btn", onclick: () => close() }, "Not now"), go)));
    const close = () => { back.remove(); document.removeEventListener("keydown", esc); };
    const esc = e => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", esc); document.body.append(back);
  }

  /* ================================================================
     ORDER DETAIL (side panel)
     ================================================================ */
  function packingSheet(w, o, tracking, grams){
    const d = w.document;
    d.title = "Packing slip - " + o.ref;
    const el = (tag, text) => { const n = d.createElement(tag); if (text != null) n.textContent = text; return n; };
    const style = el("style", `
      @page { size:A4 portrait; margin:17mm; }
      * { box-sizing:border-box; } body { margin:0; font:11pt/1.5 Arial,sans-serif; color:#141414; background:#eee; }
      main { max-width:210mm; margin:12px auto; background:white; padding:17mm; overflow-wrap:anywhere; }
      header, .columns { display:flex; justify-content:space-between; gap:24px; } header { align-items:center; border-bottom:3px solid; padding-bottom:18px; }
      .brand { display:flex; align-items:center; gap:10px; font-size:10pt; letter-spacing:.12em; } img { width:40px; }
      h1 { font-size:23pt; margin:0; } h2,th { font-size:9pt; text-transform:uppercase; letter-spacing:.1em; }
      .columns { margin:24px 0; } section {flex:1;} p {margin:3px 0;} table {width:100%; border-collapse:collapse; }
      th,td {text-align:left; padding:9px 5px; border-bottom:1px solid #aaa;} th:last-child,td:last-child{text-align:right;}
      thead {display:table-header-group;} tr,header,.columns {break-inside:avoid;} footer {margin-top:20px;font-weight:bold;text-align:right;}
      button {display:block;margin:15px auto;padding:10px 20px;cursor:pointer;} @media print {body {background:white;} main {margin:0;padding:0;max-width:none;} button {display:none;}}
    `);
    d.head.append(style);
    const print = el("button", "Print / Save as PDF"); print.onclick = () => w.print();
    const sheet = el("main"), head = el("header"), brand = el("strong", "AESTHETIC LIFESTYLE TOUCH");
    brand.className = "brand"; const mark = el("img"); mark.src = new URL("logo-mark.svg", location.href).href; mark.alt = "";
    brand.prepend(mark); head.append(brand, el("h1", "Packing slip"));
    const columns = el("div"); columns.className = "columns";
    const recipient = el("section"), parcel = el("section");
    recipient.append(el("h2", "Deliver to"), el("strong", o.name), el("p", o.phone), el("p", o.address || "Address not supplied"));
    parcel.append(el("h2", "Parcel details"), el("p", "Order ID: " + o.id), el("p", "Order date: " + new Date(o.at).toLocaleDateString("en-GB")),
      el("p", "Courier tracking: " + (tracking || "Not assigned")), el("p", "Packed weight: " + (grams ? grams + " g" : "Not recorded")));
    columns.append(recipient, parcel);
    const table = el("table"), row = table.createTHead().insertRow();
    ["Item", "Colour / size", "Quantity"].forEach(label => row.append(el("th", label)));
    const rows = table.createTBody();
    for (const item of o.items){ const tr = rows.insertRow(); for (const value of [item.name, [item.color,item.size].filter(Boolean).join(" / ") || "—", item.qty]) tr.append(el("td", value)); }
    sheet.append(head, columns, table, el("footer", "Total units: " + o.items.reduce((n,i) => n + Number(i.qty), 0)));
    d.body.append(print, sheet);
  }
  function openOrder(o, s, refresh){
    const r = s.fraud.risk.get(o.id) || { level: "low", score: 0, reasons: [] };
    openDrawer("Order " + o.ref, "", " ");
    const drawer = $("#adm-drawer"); drawer.classList.add("adm-drawer-wide");
    const body = $("#adm-drawer-body"), foot = $("#adm-drawer-foot");
    const next = NEXT[o.status] || [], msg = h("p", { class: "aw-hint", role: "alert", style: "color:var(--alt-bad);min-height:1.2em;" });
    const run = (fn, ok) => async () => { try { await fn(); toast(ok); closeDrawer(); refresh(true); } catch (e) { msg.textContent = e.message || "That didn't work."; } };
    const card = (title, ...kids) => h("div", { class: "dt-card" }, title ? h("div", { class: "dt-h" }, title) : null, kids);
    const kv = (k, v) => h("div", { class: "kv" }, h("span", {}, k), h("b", {}, v));

    const tracking = h("input", { class: "field-input", maxlength: 100, value: o.raw.trackingNumber || "" });
    const weight = h("input", { class: "field-input", type: "number", min: 1, max: 1000000, step: 1, value: o.raw.weightGrams ?? "" });
    const slip = h("button", { class: "aw-btn primary", type: "button" }, "Open A4 packing slip");
    slip.onclick = async () => {
      if (!weight.reportValidity()) return;
      const preview = window.open("", "_blank");
      if (!preview){ toast("Allow the packing slip to open in a new tab."); return; }
      preview.opener = null;
      const fields = { trackingNumber: tracking.value.trim(), weightGrams: weight.value ? Number(weight.value) : null };
      slip.disabled = true;
      try {
        if (fields.trackingNumber !== (o.raw.trackingNumber || "") || fields.weightGrams !== (o.raw.weightGrams ?? null)){
          if (SERVER){
            const result = await api("PATCH", "/api/admin/orders/" + encodeURIComponent(o.id) + "/parcel", fields);
            if (!result.ok) throw new Error(result.data?.error || "Parcel details could not be saved.");
          } else { const current = getOrderById(o.id); if (!current) throw new Error("Order not found."); saveOrder({ ...current, ...fields }); }
          Object.assign(o.raw, fields);
        }
        packingSheet(preview, o, fields.trackingNumber, fields.weightGrams);
      } catch (e){ preview.close(); msg.textContent = e.message; } finally { slip.disabled = false; }
    };
    const packaging = card("Packing slip", h("label", {}, "Courier tracking number", tracking), h("label", {}, "Packed weight (grams)", weight), slip);
    // progress
    const idx = STEPS.indexOf(o.status);
    const stepper = idx >= 0 ? h("div", { class: "stp" }, STEPS.map((k, i) => h("div", { class: "s" + (i < idx ? " done" : i === idx ? " cur" : "") }, h("i", {}, i < idx ? "✓" : String(i + 1)), h("span", {}, (STATUS[k] || [k])[0])))) : h("div", { class: "dt-banner " + ((STATUS[o.status] || [])[1] || "") }, "This order is " + ((STATUS[o.status] || [o.status])[0]).toLowerCase() + ".");
    const mainBtn = next.find(x => x !== "cancelled");
    const actions = h("div", { class: "dt-acts" },
      mainBtn ? h("button", { class: "aw-btn primary", onclick: run(() => setStatus(o, mainBtn), "Order updated.") }, ACTION[mainBtn] || "Next step") : null,
      next.includes("cancelled") ? h("button", { class: "aw-btn danger", onclick: () => confirmAction({ title: "Cancel this order?", body: "The customer is told and the stock goes back on the shelf.", confirmLabel: "Cancel order", danger: true, onConfirm: run(() => setStatus(o, "cancelled"), "Order cancelled.") }) }, "Cancel order") : null,
      !mainBtn && !next.length ? h("span", { class: "aw-sub" }, "Nothing more to do on this order.") : null);

    // payment extras
    const pay = [kv("Method", payLabel(o.pay)), kv("Status", o.paid ? "Paid" : (o.payStatus === "pending-verification" || o.pv) ? "Waiting for you to verify" : (o.payStatus || "Not paid yet"))];
    const walletRef = SERVER ? (o.wallet && o.wallet.status === "pending" ? { ref: o.wallet.reference, to: o.wallet.recipient, from: o.wallet.sender } : null) : (o.pv ? { ref: o.pv.customerTxnId, to: "", from: o.pv.walletNumber } : null);
    let verify = null;
    if (walletRef){
      const amount = h("input", { class: "field-input", type: "number", step: "0.01", placeholder: "Amount you received ৳" });
      const txn = h("input", { class: "field-input", placeholder: "Transaction ID from your app" });
      verify = card("Check your " + payLabel(o.pay) + " app", h("p", { class: "aw-sub", style: "margin-bottom:10px;" }, "Transaction ID: ", h("b", {}, walletRef.ref), walletRef.from ? [" · paid from ", h("b", {}, walletRef.from)] : null, walletRef.to ? [" · sent to ", h("b", {}, walletRef.to)] : null, ". Expected ", h("b", {}, money(o.total)), ". Match the transaction ID and the number with your wallet app, then confirm."),
        SERVER ? null : txn, amount,
        h("div", { class: "dt-acts", style: "margin-top:10px;" },
          h("button", { class: "aw-btn primary", onclick: run(async () => {
            if (SERVER){ const rr = await api("PATCH", "/api/admin/orders/" + encodeURIComponent(o.id) + "/wallet-payment", { status: "verified", amount: Number(amount.value) }); if (!rr.ok) throw new Error((rr.data && rr.data.error) || "The amount doesn't match."); }
            else { const full = getOrderById(o.id); const res = verifyOrderPayment(full, { adminTxnId: txn.value, amountReceived: Number(amount.value) }); if (!res.ok) throw new Error(!res.txnMatch ? "That transaction ID doesn't match the customer's." : "That amount doesn't match the order total."); }
            snap = null; }, "Payment verified.") }, "Payment received"),
          h("button", { class: "aw-btn danger", onclick: run(async () => {
            if (SERVER){ const rr = await api("PATCH", "/api/admin/orders/" + encodeURIComponent(o.id) + "/wallet-payment", { status: "rejected" }); if (!rr.ok) throw new Error("Couldn't reject."); }
            else rejectOrderPayment(getOrderById(o.id), "Payment not received."); snap = null; }, "Order cancelled.") }, "Not received")));
    }
    let refund = null;
    if (SERVER && o.paid && ["returned", "confirmed", "packed"].includes(o.status)){
      const ref = h("input", { class: "field-input", placeholder: "Refund reference / transaction ID" });
      refund = card("Refund", h("p", { class: "aw-sub", style: "margin-bottom:10px;" }, "Send the money back yourself first, then write the reference here."), ref,
        h("div", { class: "dt-acts", style: "margin-top:10px;" }, h("button", { class: "aw-btn", onclick: run(async () => { const rr = await api("POST", "/api/admin/orders/" + encodeURIComponent(o.id) + "/refund", { reference: ref.value.trim() }); if (!rr.ok) throw new Error((rr.data && rr.data.error) || "Couldn't record that."); }, "Refund recorded.") }, "Record refund")));
    }

    // safety
    const lvl = r.level === "high" ? "Looks risky" : r.level === "medium" ? "Worth a look" : "Looks fine";
    const safety = card("Safety check",
      h("div", { class: "sf " + r.level }, h("b", {}, lvl), h("span", {}, "risk score " + r.score + "/100")),
      r.reasons.length ? h("ul", { class: "sf-l" }, r.reasons.map(x => h("li", {}, x.text))) : h("p", { class: "aw-sub" }, "Nothing unusual about this order."),
      h("div", { class: "kv-list" }, kv("IP address", o.ip || (SERVER ? "not recorded" : "only with the live server")), kv("Phone", o.phone || "—"), kv("Account", o.account ? "Signed-in customer" : "Guest")),
      h("div", { class: "dt-acts", style: "margin-top:12px;" },
        r.blocked ? h("span", { class: "aw-tag bad" }, "Already blocked") : h("button", { class: "aw-btn danger", onclick: () => blockDialog(o, () => { closeDrawer(); refresh(true); }) }, "Block…"),
        r.level !== "low" && !okSet().has(o.id) ? h("button", { class: "aw-btn", onclick: () => { markOk(o.id); toast("Marked as fine."); closeDrawer(); refresh(true); } }, "Looks fine") : null));

    const tel = o.phone ? "tel:" + String(o.phone).replace(/[^\d+]/g, "") : "";
    const wa = o.phone ? "https://wa.me/" + (String(o.phone).replace(/\D/g, "").startsWith("880") ? String(o.phone).replace(/\D/g, "") : "880" + last10(o.phone)) : "";
    body.replaceChildren(
      h("div", { class: "dt-top" }, h("span", { class: "aw-sub" }, when(o.at) + " · " + ago(o.at)), statusChip(o.status), riskPill(r)),
      stepper, actions, msg, packaging,
      card("Customer", h("div", { class: "dt-cust" }, h("span", { class: "av" }, initials(o.name)), h("div", {}, h("b", {}, o.name), h("div", { class: "aw-sub" }, o.email || "no email"))),
        h("div", { class: "dt-links" }, tel ? h("a", { class: "aw-btn small", href: tel }, "Call " + o.phone) : null, wa ? h("a", { class: "aw-btn small", href: wa, target: "_blank", rel: "noopener" }, "WhatsApp") : null, o.email ? h("a", { class: "aw-btn small", href: "mailto:" + o.email }, "Email") : null),
        kv("Deliver to", o.address || "Pickup"), o.notes ? kv("Customer note", o.notes) : null),
      card("Items", ...o.items.map(i => h("div", { class: "dt-item" }, i.img ? h("img", { src: (window.thumb ? window.thumb(i.img, 120) : i.img), alt: "" }) : h("div", { class: "ph" }), h("div", { class: "tx" }, h("b", {}, i.name), h("span", {}, [i.color, i.size].filter(Boolean).join(" · ") || "—")), h("span", { class: "q" }, "× " + i.qty), h("span", { class: "p" }, money(i.unit * i.qty)))),
        h("div", { class: "dt-tot" }, kv("Subtotal", money(o.subtotal)), o.discount ? kv("Discount" + (o.coupon ? " (" + o.coupon + ")" : ""), "−" + money(o.discount)) : null, kv("Delivery", money(o.shipping)), o.tax ? kv("Tax", money(o.tax)) : null, h("div", { class: "kv big" }, h("span", {}, "Total"), h("b", {}, money(o.total))))),
      card("Payment", ...pay), verify, refund, safety);
    foot.replaceChildren(h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Close"),
      typeof downloadInvoice === "function" && !SERVER ? h("button", { class: "adm-btn adm-btn-ghost", onclick: () => { try { downloadInvoice(getOrderById(o.id)); } catch (e) { toast("Couldn't create the invoice."); } } }, "Invoice") : h("span", { style: "flex:1;" }));
  }

  /* ================================================================
     ORDERS SCREEN
     ================================================================ */
  const GROUPS = [["all", "All", () => true], ["new", "New", o => o.status === "pending"], ["progress", "In progress", o => ["confirmed", "packed", "shipped", "out-for-delivery", "processing"].includes(o.status)], ["done", "Delivered", o => o.status === "delivered"], ["closed", "Cancelled", o => ["cancelled", "returned", "refunded"].includes(o.status)]];
  const RANGES = [["all", "All time", 0], ["today", "Today", 1], ["week", "Last 7 days", 7], ["month", "Last 30 days", 30]];

  REGISTER("site-orders", "Orders", async function render(){
    const root = $("#view-site-orders");
    root.replaceChildren(skeleton(4));
    let s;
    try { s = await snapshot(true); } catch (e) { root.replaceChildren(h("div", { class: "aw-card aw-empty" }, h("p", { style: "margin-bottom:12px;" }, SERVER ? "Couldn't reach the server. Check that it is running and try again." : "Couldn't load orders."), h("button", { class: "aw-btn primary", onclick: render }, "Try again"))); return; }
    const st = render.state || (render.state = { q: "", g: "all", range: "all", risky: false, shown: 20 });
    const list = h("div", { class: "od-list" });
    const chips = h("div", { class: "chips" }), count = h("span", { class: "aw-sub" });
    const search = h("input", { class: "adm-input", placeholder: "Search name, phone, order number, product…", "aria-label": "Search orders" }); search.value = st.q;
    const range = h("select", { class: "adm-input", "aria-label": "Date range" }, RANGES.map(([v, l]) => h("option", { value: v, selected: v === st.range }, l)));
    const rk = h("button", { class: "aw-chip" + (st.risky ? " on" : ""), onclick: () => { st.risky = !st.risky; rk.classList.toggle("on", st.risky); st.shown = 20; draw(); } });
    const inRange = o => { const d = RANGES.find(x => x[0] === st.range)[2]; if (!d) return true; if (d === 1) return new Date(o.at).toDateString() === new Date().toDateString(); return o.at >= Date.now() - d * DAY; };
    const text = o => [o.ref, o.name, o.phone, o.email, o.status, o.items.map(i => i.name).join(" ")].join(" ").toLowerCase();
    const visible = () => { const g = GROUPS.find(x => x[0] === st.g)[2], q = st.q.trim().toLowerCase(); return s.orders.filter(o => g(o) && inRange(o) && (!q || text(o).includes(q)) && (!st.risky || (s.fraud.risk.get(o.id) || {}).level !== "low")); };
    function paintChips(){
      chips.replaceChildren(...GROUPS.map(([k, label, f]) => { const n = s.orders.filter(f).length; return h("button", { class: "aw-chip" + (st.g === k ? " on" : ""), onclick: () => { st.g = k; st.shown = 20; paintChips(); draw(); } }, label, h("span", { class: "n" }, n)); }));
      const riskyN = s.orders.filter(o => (s.fraud.risk.get(o.id) || {}).level !== "low" && (s.fraud.risk.get(o.id))).length;
      rk.replaceChildren(svg('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>', 13), " Suspicious", h("span", { class: "n" }, riskyN));
    }
    function row(o){
      const r = s.fraud.risk.get(o.id), pills = o.items.slice(0, 3);
      return h("button", { class: "od-row", onclick: () => openOrder(o, s, reload) },
        h("span", { class: "c1" }, h("span", { class: "av" }, initials(o.name)), h("span", { class: "tx" }, h("b", {}, o.name), h("span", {}, o.phone || o.email || "—"))),
        h("span", { class: "c2" }, h("b", {}, o.ref), h("span", {}, ago(o.at))),
        h("span", { class: "c3" }, h("span", { class: "th" }, pills.map(i => i.img ? h("img", { src: window.thumb ? window.thumb(i.img, 80) : i.img, alt: "" }) : h("i", {})), o.items.length > 3 ? h("em", {}, "+" + (o.items.length - 3)) : null), h("span", { class: "nm" }, trunc(o.items.map(i => i.name).join(", "), 38))),
        h("span", { class: "c4" }, h("b", {}, money(o.total)), h("span", { class: o.paid ? "ok" : "" }, o.paid ? "Paid" : payLabel(o.pay))),
        h("span", { class: "c5" }, statusChip(o.status), riskPill(r, true)),
        h("span", { class: "c6" }, svg('<path d="M9 6l6 6-6 6"/>', 16)));
    }
    function draw(){
      const rows = visible(); count.textContent = rows.length + (rows.length === 1 ? " order" : " orders");
      list.replaceChildren(...(rows.length ? rows.slice(0, st.shown).map(row) : [h("div", { class: "aw-empty", style: "padding:56px 20px;" }, s.orders.length ? "No orders match these filters." : "No orders yet. When a customer buys something it shows up here — and you get a ping.")]));
      if (rows.length > st.shown) list.append(h("button", { class: "aw-btn", style: "align-self:center;margin:14px;", onclick: () => { st.shown += 20; draw(); } }, "Show more (" + (rows.length - st.shown) + " left)"));
    }
    function reload(force){ if (force) snap = null; render(); }
    search.addEventListener("input", () => { st.q = search.value; st.shown = 20; draw(); });
    range.addEventListener("change", () => { st.range = range.value; st.shown = 20; draw(); });
    const exportCsv = () => {
      const rows = visible(), esc = v => '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"';
      const csv = ["Order,Date,Customer,Phone,Email,Address,Items,Total,Payment,Status"].concat(rows.map(o => [o.ref, new Date(o.at).toISOString(), o.name, o.phone, o.email, o.address, o.items.map(i => i.qty + "x " + i.name).join("; "), o.total, payLabel(o.pay), (STATUS[o.status] || [o.status])[0]].map(esc).join(","))).join("\n");
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = "orders.csv"; a.click(); URL.revokeObjectURL(a.href);
    };
    const need = attention(s);
    paintChips(); draw();
    root.replaceChildren(show(h("div", { "data-enter": "" },
      need.length ? h("button", { class: "fr-banner", onclick: () => setAdminView("site-fraud") }, svg('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>', 18), h("span", {}, h("b", {}, need.length + (need.length === 1 ? " order looks suspicious" : " orders look suspicious")), " — see why and block the senders"), h("span", { class: "go" }, "Open Fraud Shield →")) : null,
      h("div", { class: "od-tools" }, search, range, h("div", { class: "grow" }), h("button", { class: "aw-btn", onclick: exportCsv }, "Export CSV")),
      h("div", { class: "od-tools", style: "margin-top:10px;" }, chips, rk, h("div", { class: "grow" }), count),
      h("div", { class: "aw-card", style: "padding:6px;margin-top:14px;" }, list))));
  });

  /* ================================================================
     FRAUD SHIELD SCREEN
     ================================================================ */
  REGISTER("site-fraud", "Fraud shield", async function render(){
    const root = $("#view-site-fraud");
    root.replaceChildren(skeleton(3));
    let s;
    try { s = await snapshot(true); } catch (e) { root.replaceChildren(h("div", { class: "aw-card aw-empty" }, h("p", { style: "margin-bottom:12px;" }, "Couldn't load orders."), h("button", { class: "aw-btn primary", onclick: render }, "Try again"))); return; }
    const st = render.state || (render.state = { tab: "ip" });
    const f = s.fraud, need = attention(s), high = need.filter(o => f.risk.get(o.id).level === "high").length, med = need.length - high;
    const reload = () => { snap = null; render(); };
    const stat = (label, n, hint, cls) => h("div", { class: "fs-stat " + (cls || "") }, h("span", { class: "lbl" }, label), h("span", { class: "big" }, String(n)), h("span", { class: "hint" }, hint));

    /* orders that need a decision */
    const review = h("div", { class: "fs-list" }, need.length ? need.sort((a, b) => f.risk.get(b.id).score - f.risk.get(a.id).score).map(o => {
      const r = f.risk.get(o.id), cancellable = ["pending", "confirmed", "packed"].includes(o.status);
      return h("div", { class: "fs-item " + r.level },
        h("div", { class: "hd" }, h("span", { class: "av" }, initials(o.name)), h("div", { class: "who" }, h("b", {}, o.name), h("span", {}, [o.phone, o.ip].filter(Boolean).join(" · "))),
          h("div", { class: "meta" }, h("b", {}, money(o.total)), h("span", {}, o.ref + " · " + ago(o.at))), riskPill(r)),
        h("div", { class: "why" }, r.reasons.slice(0, 5).map(x => h("span", { class: "pt" }, x.text))),
        h("div", { class: "acts" },
          h("button", { class: "aw-btn small", onclick: () => openOrder(o, s, reload) }, "Open order"),
          cancellable ? h("button", { class: "aw-btn small danger", onclick: () => confirmAction({ title: "Cancel this order?", body: "The customer is told and the stock goes back on the shelf.", confirmLabel: "Cancel order", danger: true, onConfirm: async () => { try { await setStatus(o, "cancelled"); toast("Order cancelled."); reload(); } catch (e) { toast(e.message); } } }) }, "Cancel order") : null,
          h("button", { class: "aw-btn small primary", onclick: () => blockDialog(o, reload) }, "Block…"),
          h("button", { class: "aw-btn small", onclick: () => { markOk(o.id); toast("Marked as fine."); reload(); } }, "Looks fine")));
    }) : [h("div", { class: "fs-clear" }, svg('<path d="M12 3l8 3v6c0 5-3.5 7.5-8 9-4.5-1.5-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>', 30), h("b", {}, "All clear"), h("span", {}, "Nothing suspicious right now. New orders are checked automatically."))]);

    /* repeat senders */
    const TABS = [["ip", "IP address"], ["phone", "Phone"], ["email", "Email / account"], ["address", "Address"]];
    const tabs = h("div", { class: "seg2" }), tbl = h("div", {});
    const paintGroups = () => {
      tabs.replaceChildren(...TABS.map(([k, l]) => h("button", { class: st.tab === k ? "on" : "", onclick: () => { st.tab = k; paintGroups(); } }, l)));
      const rows = f.groups[st.tab] || [];
      if (st.tab === "ip" && !f.hasIp){ tbl.replaceChildren(h("div", { class: "aw-empty" }, SERVER ? "No IP addresses recorded yet. They are saved with every new order from now on." : "IP addresses are only known when the website runs with its server. Phone, email and address checks work already.")); return; }
      tbl.replaceChildren(rows.length ? h("div", { class: "gr-list" }, rows.slice(0, 30).map(g => {
        const pending = g.orders.filter(o => ["pending", "confirmed", "packed"].includes(o.status));
        return h("div", { class: "gr-row" },
          h("div", { class: "k" }, h("b", {}, trunc(g.label || g.key, 46)), h("span", {}, g.names + (g.names === 1 ? " name" : " different names") + " · " + g.phones + (g.phones === 1 ? " phone" : " phones") + " · last " + ago(g.lastAt))),
          h("div", { class: "n" }, h("b", {}, g.count), h("span", {}, "orders")),
          h("div", { class: "n" }, h("b", { class: g.bad ? "bad" : "" }, g.bad), h("span", {}, "cancelled")),
          h("div", { class: "n" }, h("b", {}, money(g.total)), h("span", {}, "total")),
          h("div", { class: "r" }, g.risk >= 30 ? h("span", { class: "rk " + (g.risk >= 60 ? "high" : "medium") + " s" }, g.risk >= 60 ? "High risk" : "Check") : h("span", { class: "aw-tag good" }, "Fine")),
          h("div", { class: "a" },
            h("button", { class: "aw-btn small", onclick: () => { const o = g.orders[0]; openOrder(o, s, reload); } }, "Latest order"),
            g.blocked ? h("span", { class: "aw-tag bad" }, "Blocked") : (st.tab !== "address" ? h("button", { class: "aw-btn small danger", onclick: () => confirmAction({ title: "Block this " + (st.tab === "ip" ? "IP address" : st.tab === "phone" ? "phone number" : "email") + "?", body: (pending.length ? pending.length + " open order(s) from it stay open until you cancel them. " : "") + "It won't be able to place new orders.", confirmLabel: "Block", danger: true, onConfirm: async () => { try { await Block.add(st.tab === "address" ? "phone" : st.tab, g.label || g.key, "Repeat sender"); toast("Blocked."); reload(); } catch (e) { toast(e.message); } } }) }, "Block") : null),
            pending.length > 1 ? h("button", { class: "aw-btn small", onclick: () => confirmAction({ title: "Cancel " + pending.length + " orders?", body: "All open orders from this sender are cancelled and the stock returns to the shelf.", confirmLabel: "Cancel them", danger: true, onConfirm: async () => { let n = 0; for (const o of pending){ try { await setStatus(o, "cancelled"); n++; } catch (e) { /* skip */ } } toast(n + " cancelled."); reload(); } }) }, "Cancel " + pending.length + " open") : null));
      })) : h("div", { class: "aw-empty" }, "No repeat senders here. Anyone who orders more than once from the same " + (st.tab === "ip" ? "IP address" : st.tab === "phone" ? "phone number" : st.tab === "email" ? "email" : "address") + " shows up in this list."));
    };

    /* block list */
    const kind = h("select", { class: "adm-input" }, h("option", { value: "phone" }, "Phone number"), h("option", { value: "ip" }, "IP address"), h("option", { value: "email" }, "Email"));
    const val = h("input", { class: "adm-input", placeholder: "Value to block", style: "min-width:200px;flex:1;" }), why = h("input", { class: "adm-input", placeholder: "Reason (optional)", style: "min-width:160px;" });
    const bl = h("div", { class: "bl-list" }, s.blocked.length ? s.blocked.map(b => h("div", { class: "bl" }, h("span", { class: "k" }, b.kind === "ip" ? "IP" : b.kind === "phone" ? "Phone" : "Email"), h("b", {}, b.value), h("span", { class: "r" }, b.reason || ""), h("button", { class: "aw-btn small", onclick: async () => { try { await Block.remove(b.kind, b.value); toast("Unblocked."); reload(); } catch (e) { toast(e.message); } } }, "Unblock"))) : [h("p", { class: "aw-sub" }, "Nobody is blocked.")]);
    const addBlock = async () => { try { await Block.add(kind.value, val.value, why.value.trim()); toast("Blocked."); reload(); } catch (e) { toast(e.message); } };

    paintGroups();
    const checked = s.orders.filter(o => o.at >= Date.now() - 30 * DAY).length;
    root.replaceChildren(show(h("div", { "data-enter": "" },
      SERVER ? null : h("div", { class: "td-note" }, h("b", {}, "Checking without IP addresses. "), "On your own computer the website can't see visitors' IP addresses, so these checks use phone numbers, names, addresses and order history. When the live site runs with its server, IP address checks switch on automatically, and a block also works for every visitor."),
      h("div", { class: "fs-stats" }, stat("Orders checked", checked, "last 30 days"), stat("High risk", high, high ? "needs a decision" : "none right now", high ? "hot" : ""), stat("Worth a look", med, med ? "see the reasons below" : "none right now", med ? "warm" : ""), stat("Blocked", s.blocked.length, s.blocked.length === 1 ? "sender" : "senders")),
      h("div", { class: "aw-card fs-card" }, h("div", { class: "td-sec" }, h("div", {}, h("div", { class: "td-h" }, "Needs your review"), h("div", { class: "td-s" }, "Orders that look unusual. Nothing is blocked until you decide."))), review),
      h("div", { class: "aw-card fs-card" }, h("div", { class: "td-sec" }, h("div", {}, h("div", { class: "td-h" }, "Who orders the most"), h("div", { class: "td-s" }, "Repeat senders — many orders from one place is the classic sign of fake orders.")), tabs), tbl),
      h("div", { class: "aw-card fs-card" }, h("div", { class: "td-sec" }, h("div", {}, h("div", { class: "td-h" }, "Block list"), h("div", { class: "td-s" }, "These senders get a polite refusal when they try to order."))), bl,
        h("div", { class: "aw-row aw-wrap", style: "margin-top:14px;" }, kind, val, why, h("button", { class: "aw-btn primary", onclick: addBlock }, "Block"))),
      h("div", { class: "fs-how" }, h("b", {}, "How the score works. "), "Shared Wi-Fi and mobile networks can make honest customers look alike, so read the reasons before you block. Each order gets points for things like many orders from one IP address in a day, one phone with different names, a phone number that isn't a real mobile, a made-up name, a throw-away email, a filler address, earlier cancelled orders, or being on your block list. 60+ is “High risk”, 30–59 is “Check”."))));
  });

  window.AdminOps = { snapshot, attention, Block, okSet, riskPill, statusChip, openOrder, fetchOrders, analyze, STATUS, payLabel, last10, initials, ago, when, blockDialog, setStatus };
})();
