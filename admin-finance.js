/* ================================================================
   ADMIN — FINANCE (the business model)
   Ported from the owner's finance app: every cost is spread over the products to give the real cost of one unit
   (landed cost), and the engine works out what each product must sell for to reach the profit goal.
   Screens: Overview · Products · Costs · Sales · Budget & goal · Before launch.
   Stored on the server (admin only, one JSON document with a revision check); falls back to this browser when
   there is no server. All numbers are worked out here in the browser.
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined") return;
  const { h, svg, money, toast, SERVER, api, skeleton } = AdminKit;
  const content = document.getElementById("admin-content");
  const REGISTER = (key, title, render) => { VIEW_TITLES[key] = title; VIEW_RENDERERS[key] = render; content.appendChild(h("div", { class: "admin-view", "data-view": key, id: "view-" + key })); };
  const $ = (sel, root) => (root || document).querySelector(sel);
  const show = el => { el.classList.add("in"); el.querySelectorAll("[data-enter]").forEach(e => e.classList.add("in")); return el; };
  const openWide = title => { openDrawer(title, "", " "); $("#adm-drawer").classList.add("adm-drawer-wide"); return { body: $("#adm-drawer-body"), foot: $("#adm-drawer-foot") }; };

  /* ---------------- small helpers ---------------- */
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const toNum = v => { const n = Number(String(v == null ? "" : v).replace(/[,\s৳]/g, "")); return Number.isFinite(n) ? n : 0; };
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const sum = a => a.reduce((x, y) => x + y, 0);
  const ceil10 = n => Math.ceil((n - 1e-9) / 10) * 10;
  const pct = n => Math.round(n) + "%";
  const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const dayIdx = s => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(s)); return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5) : NaN; };   // calendar days, same in every time zone
  const daysBetween = (a, b) => dayIdx(b) - dayIdx(a);
  const niceDate = s => { try { return new Date(s + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" }); } catch (e) { return s; } };

  /* ---------------- categories and budget ---------------- */
  /* line icons (no emoji anywhere) */
  const ICON = {
    box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    ship: '<path d="M3 16l2.2 4h13.6L21 16z"/><path d="M6 16v-5h12v5M9 11V7h6v4"/>',
    ads: '<path d="M4 10v4h3l7 4V6L7 10z"/><path d="M17 9a4 4 0 010 6"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8h14v-8M12 8v12"/><path d="M12 8c-2 0-4-1-4-3s3-2 4 1c1-3 4-3 4-1s-2 3-4 3z"/>',
    truck: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    repeat: '<path d="M17 3l4 4-4 4"/><path d="M3 11V9a2 2 0 012-2h16M7 21l-4-4 4-4"/><path d="M21 13v2a2 2 0 01-2 2H3"/>',
    tool: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V6a2 2 0 012-2h2a2 2 0 012 2v2M3 13h18"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
  };
  const ico = (k, size) => svg(ICON[k] || ICON.box, size || 20);
  const CATS = {
    product:   { label: "Buying products", icon: "box", hint: "What you pay suppliers for the goods" },
    shipping:  { label: "Shipping & customs", icon: "ship", hint: "Cargo, customs, local transport" },
    ads:       { label: "Advertising", icon: "ads", hint: "Facebook / TikTok / influencer ads" },
    packaging: { label: "Packaging", icon: "gift", hint: "Boxes, poly, tape, stickers" },
    courier:   { label: "Courier", icon: "truck", hint: "Delivery fees you pay yourself" },
    returns:   { label: "Return costs", icon: "undo", hint: "Fees on returned parcels" },
    other:     { label: "Other", icon: "receipt", hint: "Photos, travel, anything else" },
  };
  const EXPENSE_CATS = ["ads", "shipping", "packaging", "courier", "other"];
  const DEFAULT_BUDGET = { product: 50, shipping: 15, ads: 20, packaging: 4, courier: 3, other: 3, reserve: 5 };
  const BUDGET_KEYS = Object.keys(DEFAULT_BUDGET);
  const BUDGET_LABEL = { product: "Buying products", shipping: "Shipping & customs", ads: "Advertising", packaging: "Packaging", courier: "Courier", other: "Other & returns", reserve: "Emergency reserve" };
  const BUDGET_HINT = { product: "About half of your capital goes into goods", shipping: "Cargo, customs, local transport", ads: "Ads are what bring sales on a viral product", packaging: "Box, poly, tape, stickers", courier: "Delivery fees you pay yourself", other: "Photos, travel, return fees", reserve: "Cash you keep untouched for surprises" };
  const COLORS = { product: "#111111", shipping: "#5b5b55", ads: "#9a8f7a", packaging: "#c9c2b4", courier: "#8aa0a8", returns: "#b23b3b", other: "#dcd8cf" };

  /* ---------------- data ---------------- */
  const newBatch = (o = {}) => ({
    id: uid(), name: o.name || "My first batch", createdAt: Date.now(), capital: toNum(o.capital), target: toNum(o.target),
    days: Math.max(0, Math.floor(toNum(o.days))), startDate: o.startDate || today(), returnRate: o.returnRate ?? 5, codRate: o.codRate ?? 1,
    allocBy: o.allocBy || "value", status: o.status || "active", hidden: false, recoverSetup: false, budget: { ...DEFAULT_BUDGET }, limits: {}, warnAt: 80, products: [], expenses: [], sales: [],
  });
  const LOCAL_KEY = "alt_finance_v1";
  const Fin = {
    data: null, rev: 0, loaded: false, saving: null, dirty: false,
    migrate(d){
      d = d && typeof d === "object" ? d : {};
      d.batches = (Array.isArray(d.batches) ? d.batches : []).map(b => Object.assign(newBatch(), b, { budget: Object.assign({ ...DEFAULT_BUDGET }, b.budget || {}), limits: b.limits || {}, products: b.products || [], expenses: b.expenses || [], sales: b.sales || [] }));
      d.setup = Array.isArray(d.setup) ? d.setup : [];
      if (!d.batches.some(b => b.id === d.activeId)) d.activeId = d.batches[0] ? d.batches[0].id : null;
      return d;
    },
    orders: [], ordersAt: 0, web: new Map(), webProducts: [],
    async loadWebProducts(){ try { this.webProducts = await AdminKit.loadProducts(true); } catch (e) { /* website products unavailable */ } },
    /* every order your customers placed on the website (newest first, up to 500) */
    async loadOrders(){
      if (!SERVER) return;
      let all = [];
      try { for (let off = 0; off < 500; off += 100){ const r = await api("GET", "/api/admin/orders?offset=" + off); if (!r.ok) break; const list = r.data.orders || []; all = all.concat(list); if (list.length < 100) break; } }
      catch (e) { return; }
      this.orders = all; this.ordersAt = Date.now();
    },
    /* turn website orders into sales for the batch that owns each linked product (the latest batch that had started by the order date) */
    refreshWeb(){
      const map = new Map(), byWeb = new Map();
      for (const b of this.data.batches.filter(x => x.status !== "planning")) for (const p of b.products){ if (p.webId == null || p.webId === "") continue; const k = String(p.webId); if (!byWeb.has(k)) byWeb.set(k, []); byWeb.get(k).push({ b, p }); }
      byWeb.forEach(list => list.sort((x, y) => String(x.b.startDate).localeCompare(String(y.b.startDate))));
      const STATUS = { delivered: "delivered", confirmed: "pending", packed: "pending", shipped: "pending", "out-for-delivery": "pending", returned: "returned" };   // pending (not yet confirmed) and cancelled orders are not sales
      const localDate = ms => { const d = new Date(ms); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
      for (const o of this.orders){
        const st = STATUS[o.status]; if (!st) continue;
        const date = localDate(o.createdAt || Date.now());
        (o.items || []).forEach((it, i) => {
          const list = byWeb.get(String(it.productId)); if (!list) return;
          let hit = null; for (const x of list) if (String(x.b.startDate) <= date) hit = x;
          if (!hit) return;
          if (!map.has(hit.b.id)) map.set(hit.b.id, []);
          map.get(hit.b.id).push({ id: "web-" + o.id + "-" + i, productId: hit.p.id, qty: toNum(it.qty), price: toNum(it.unitMinor) / 100, discount: 0, date, status: st, returnCost: 0, auto: true, orderId: o.id });
        });
      }
      this.web = map;
    },
    async load(force){
      if (this.loaded && !force){
        if (SERVER && Date.now() - this.ordersAt > 60000){ await this.loadOrders(); this.refreshWeb(); }   // keep website sales fresh
        return;
      }
      let raw = null;
      if (SERVER){
        const r = await api("GET", "/api/admin/finance");
        if (!r.ok) throw new Error("finance");
        raw = r.data.data; this.rev = r.data.rev || 0;
      } else { try { raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null"); } catch (e) { raw = null; } }
      this.data = this.migrate(raw); this.loaded = true;
      await Promise.all([this.loadOrders(), this.loadWebProducts()]); this.refreshWeb();
    },
    batch(){ return this.data.batches.find(b => b.id === this.data.activeId) || null; },
    async save(catalogProduct){
      this.refreshWeb();   // product links may have changed
      if (!SERVER){ try { localStorage.setItem(LOCAL_KEY, JSON.stringify(this.data)); } catch (e) { toast("Couldn't save in this browser."); } return; }
      const send = async () => {
        let r;
        try { r = await api("PATCH", catalogProduct ? "/api/admin/finance/catalog-product" : "/api/admin/finance", { rev: this.rev, data: this.data, catalogProduct }); }
        catch (e) { toast("Couldn't reach the server — not saved."); return false; }
        if (r.ok){
          this.rev = r.data.rev;
          if (catalogProduct && r.data.webId){
            const batch = this.data.batches.find(b => b.id === catalogProduct.batchId);
            const item = batch?.products.find(p => p.id === catalogProduct.id);
            if (item) item.webId = r.data.webId;
            AdminKit.clearProductCache();
            await this.loadWebProducts();
            this.refreshWeb();
          }
          return true;
        }
        if (r.status === 409){ toast("Finance changed in another tab — reloading."); await this.load(true); return false; }
        toast((r.data && r.data.error) || "Couldn't save."); return false;
      };
      this.saving = (this.saving || Promise.resolve()).then(send, send);
      return this.saving;
    },
  };

  /* ================================================================
     THE ENGINE (same rules as the finance app)
     ================================================================ */
  const salesOf = b => b.sales.concat(Fin.web.get(b.id) || []);   // sales you typed in + website orders of linked products
  function setupTotal(data){
    return sum((data.setup || []).map(s => {
      const amt = toNum(s.amount);
      if (!s.monthly) return amt;
      const months = Math.max(1, Math.floor(daysBetween(s.date || today(), today()) / 30) + 1);
      return amt * months;
    }));
  }
  function compute(b, data){
    const r = clamp(toNum(b.returnRate), 0, 90) / 100, cod = clamp(toNum(b.codRate), 0, 50) / 100, factor = (1 - r) * (1 - cod);
    const items = b.products.map(p => { const units = Math.max(0, Math.floor(toNum(p.units))), purchase = units * toNum(p.unitCost); return { p, units, purchase, byCat: { product: purchase }, delivered: 0, pending: 0, returned: 0, orders: 0, gross: 0, revenue: 0, pendingNet: 0 }; });
    const byId = new Map(items.map(x => [x.p.id, x]));
    const cat = { product: 0, shipping: 0, ads: 0, packaging: 0, courier: 0, returns: 0, other: 0 };
    items.forEach(x => { cat.product += x.purchase; });
    const add = (x, k, v) => { x.byCat[k] = (x.byCat[k] || 0) + v; };
    const allWeighted = items.length > 0 && items.every(x => toNum(x.p.weight) > 0);
    const weightsFor = k => items.map(x => (k === "shipping" && allWeighted) ? toNum(x.p.weight) * x.units : (b.allocBy === "units" ? x.units : x.purchase));
    let unallocated = 0;
    const spread = (k, v) => { const w = weightsFor(k), W = sum(w); if (W > 0) items.forEach((x, i) => add(x, k, v * w[i] / W)); else unallocated += v; };
    for (const e of b.expenses){
      const v = toNum(e.amount), k = Object.prototype.hasOwnProperty.call(cat, e.category) ? e.category : "other";
      cat[k] += v;
      const x = e.productId && byId.get(e.productId);
      if (x) add(x, k, v); else spread(k, v);
    }
    let revenue = 0, pendingNet = 0, deliveredOrders = 0, pendingOrders = 0, returnedOrders = 0;
    for (const s of salesOf(b)){
      const x = byId.get(s.productId), qty = Math.max(0, toNum(s.qty)), sCod = s.cod != null && s.cod !== "" ? clamp(toNum(s.cod), 0, 50) / 100 : cod;
      const gross = Math.max(0, qty * toNum(s.price) - toNum(s.discount)), net = gross * (1 - sCod);
      if (s.status === "returned"){ const rc = toNum(s.returnCost); cat.returns += rc; returnedOrders++; if (x){ add(x, "returns", rc); x.returned += qty; } else unallocated += rc; }
      else if (s.status === "pending"){ pendingNet += net; pendingOrders++; if (x){ x.pending += qty; x.pendingNet += net; } }
      else { revenue += net; deliveredOrders++; if (x){ x.delivered += qty; x.revenue += net; x.gross += gross; x.orders++; } }
    }
    let stockValue = 0, transitValue = 0, cogs = 0, remainingUnits = 0;
    for (const x of items){
      x.total = sum(Object.values(x.byCat)); x.unit = x.units ? x.total / x.units : 0;
      x.remaining = Math.max(0, x.units - x.delivered - x.pending);
      x.cogs = x.delivered * x.unit; x.profit = x.revenue - x.cogs;
      stockValue += x.remaining * x.unit; transitValue += x.pending * x.unit; cogs += x.cogs; remainingUnits += x.remaining;
    }
    const setup = setupTotal(data || { setup: [] });
    const capital = toNum(b.capital), baseTarget = toNum(b.target), target = baseTarget + (b.recoverSetup ? setup : 0);
    const spent = sum(Object.values(cat)), unspent = capital - spent, cash = unspent + revenue, profit = revenue - cogs - unallocated;
    const need = target - cash - pendingNet, k = stockValue > 0 ? need / stockValue : null;
    for (const x of items){
      x.breakeven = x.unit / (1 - cod);
      x.goalRaw = (k != null && x.remaining > 0) ? Math.max(x.unit * k / factor, x.breakeven) : x.breakeven;
      x.goalPrice = ceil10(x.goalRaw);
      x.myPrice = toNum(x.p.myPrice); x.planned = x.myPrice > 0 ? x.myPrice : x.goalPrice;
      x.unitProfit = x.planned * (1 - cod) - x.unit;
    }
    const projected = cash + pendingNet + sum(items.map(x => x.remaining * x.planned * factor));
    return { items, cat, capital, target, baseTarget, setup, spent, unspent, cash, revenue, pendingNet, stockValue, transitValue, cogs, profit, unallocated, need, k, r, cod, factor, projected, gap: target - projected, remainingUnits, deliveredOrders, pendingOrders, returnedOrders, targetProfit: baseTarget - capital };
  }
  const limitOf = (b, k) => (toNum((b.limits || {})[k]) > 0 ? toNum(b.limits[k]) : toNum(b.capital) * toNum(b.budget[k]) / 100);
  const budgetActual = c => ({ product: c.cat.product, shipping: c.cat.shipping, ads: c.cat.ads, packaging: c.cat.packaging, courier: c.cat.courier, other: c.cat.other + c.cat.returns, reserve: Math.max(0, c.unspent) });
  function pace(b, c){
    const days = Math.floor(toNum(b.days)); if (days <= 0 || !c.items.length) return null;
    const t = today(), dayNo = Math.max(1, daysBetween(b.startDate || t, t) + 1), daysLeft = days - dayNo + 1, left = c.remainingUnits;
    const avgNet = left > 0 ? sum(c.items.map(x => x.remaining * x.planned * c.factor)) / left : 0;
    const soldOn = d => sum(salesOf(b).filter(s => s.status !== "returned" && s.date === d).map(s => toNum(s.qty)));
    const soldToday = soldOn(t), reached = c.need <= 0;
    const needUnits = reached ? 0 : (avgNet > 0 ? Math.ceil(c.need / avgNet) : Infinity);
    const perDay = sum(salesOf(b).filter(s => s.status !== "returned").map(s => toNum(s.qty))) / dayNo;
    const targetToday = daysLeft > 0 ? (reached && soldToday === 0 ? 0 : Math.max(1, Math.ceil((needUnits + soldToday) / Math.max(1, daysLeft)))) : 0;
    return { days, dayNo, daysLeft, needUnits, reached, soldToday, targetToday, perDay, enough: needUnits <= left };
  }
  function insights(b, c, data){
    const out = [], cap = c.capital, push = (lvl, t) => out.push({ lvl, t });
    if (b.status === "planning") push("info", "This batch is an estimate. It is not counted in your Store totals. Edit it in Budget & goal and set it to Real when you actually buy.");
    if (!cap) push("info", "Start in Budget & goal: set how much money you are putting in and how much you want to end up with.");
    else if (c.baseTarget <= cap) push("warn", "Your goal (" + money(c.baseTarget) + ") is not above your capital, so there is no profit to plan for. Raise the goal.");
    if (!b.products.length){ push("info", "Add your first product: how many units and what you paid for each. Then add ads, shipping and packaging costs and the real cost per unit appears."); return out; }
    if (c.target > 0 && c.cash >= c.target) push("good", "Goal reached! You hold " + money(c.cash) + ".");
    if (c.unspent < 0) push("danger", "You have spent " + money(-c.unspent) + " more than your capital. Sales must cover it, so selling prices were raised to match.");
    if (!b.expenses.length) push("info", "No costs yet (ads, shipping, packaging). Without them the cost per unit looks lower than it really is.");
    if (cap > 0){
      const act = budgetActual(c), wr = clamp(toNum(b.warnAt) || 80, 10, 100) / 100;
      for (const key of ["product", "shipping", "ads", "packaging", "courier", "other"]){
        const actual = act[key], lim = limitOf(b, key); if (lim <= 0 || actual <= 0) continue;
        if (actual > lim) push("danger", BUDGET_LABEL[key] + " is over its limit: " + money(actual) + " spent of " + money(lim) + " (" + money(actual - lim) + " over). Every extra taka raises the cost per unit.");
        else if (key !== "product" && actual >= lim * wr) push("warn", BUDGET_LABEL[key] + " has used " + pct(actual / lim * 100) + " of its limit — only " + money(lim - actual) + " left." + (key === "ads" ? " Check what the last ads sold before spending more." : ""));
      }
      const resMin = limitOf(b, "reserve");
      if (c.unspent >= 0 && c.unspent < resMin && c.spent > 0) push("warn", "Emergency reserve is low: " + money(c.unspent) + " left, your minimum is " + money(resMin) + ". Hold new spending until sales bring cash in.");
    }
    for (const x of c.items){
      if (x.remaining <= 0 || x.myPrice <= 0) continue;
      if (x.myPrice < x.breakeven) push("danger", x.p.name + ": your price " + money(x.myPrice) + " is below cost — you lose money on each. Charge at least " + money(ceil10(x.breakeven)) + ".");
      else if (x.myPrice < x.goalPrice) push("warn", x.p.name + ": " + money(x.myPrice) + " makes a profit but won't reach your goal. The goal needs " + money(x.goalPrice) + ".");
    }
    if (c.gap > 1 && c.remainingUnits > 0 && c.cash < c.target) push("info", "At current prices you'll end with about " + money(c.projected) + ". You need " + money(c.gap) + " more — about " + money(c.gap / (c.remainingUnits * c.factor)) + " extra per unit.");
    if (c.pendingOrders) push("info", money(c.pendingNet) + " from " + c.pendingOrders + " parcels is still with the courier.");
    if (c.cat.ads > 0 && c.deliveredOrders > 0) push("info", "Ad cost per delivered order: " + money(c.cat.ads / c.deliveredOrders) + ".");
    const closed = c.deliveredOrders + c.returnedOrders;
    if (closed >= 4){ const rr = c.returnedOrders / closed; if (rr > c.r + 0.02) push("warn", "Return rate is " + pct(rr * 100) + " but your buffer is " + pct(c.r * 100) + ". Raise the buffer in Budget & goal so prices come out right."); }
    if (c.unallocated > 0) push("warn", money(c.unallocated) + " of costs could not be assigned to any product (add products first).");
    if (!out.length) push("good", "All good — you are inside budget and your prices match the goal.");
    const rank = { danger: 0, good: 1, warn: 2, info: 3 };
    return out.sort((a, z) => rank[a.lvl] - rank[z.lvl]);
  }

  /* ================================================================
     UI PIECES
     ================================================================ */
  const failBox = (msg, retry) => h("div", { class: "aw-card aw-empty" }, h("p", { style: "margin-bottom:12px;" }, msg), h("button", { class: "aw-btn primary", onclick: retry }, "Try again"));
  async function ready(root, render){
    root.replaceChildren(skeleton(3));
    try { await Fin.load(); return true; }
    catch (e) { root.replaceChildren(failBox(SERVER ? "Couldn't reach the server." : "Couldn't load.", render)); return false; }
  }
  const stat = (label, value, sub, tone) => h("div", { class: "fn-stat" + (tone ? " " + tone : "") }, h("span", { class: "fn-l" }, label), h("span", { class: "fn-v" }, value), sub ? h("span", { class: "fn-s" }, sub) : null);
  const card = (title, sub, ...kids) => h("section", { class: "aw-card fn-card" }, h("div", { class: "fn-ch" }, h("div", {}, h("div", { class: "fn-ct" }, title), sub ? h("div", { class: "fn-cs" }, sub) : null)), ...kids);
  const fieldRow = (label, input, hint) => h("label", { class: "fn-f" }, h("span", { class: "fn-fl" }, label), input, hint ? h("span", { class: "fn-fh" }, hint) : null);
  /* amounts are shown with Indian grouping as you type (1,00,000); pass { plain: true } for %, kg and day counts */
  const groupIN = str => { const [i, d] = String(str).replace(/[^\d.]/g, "").split("."); const g = (i || "").replace(/^0+(?=\d)/, "").replace(/\B(?=(\d\d)+\d(?!\d))/g, ","); return d !== undefined ? g + "." + d.slice(0, 2) : g; };
  function numInput(value, ph, attrs){
    const plain = attrs && attrs.plain, opts = Object.assign({}, attrs || {}); delete opts.plain;
    const raw = value == null || value === 0 ? "" : String(value);
    const input = h("input", Object.assign({ class: "adm-input", inputmode: "decimal", placeholder: ph || "0", value: plain ? raw : groupIN(raw) }, opts));
    if (!plain) input.addEventListener("input", () => {
      const before = input.value, caret = input.selectionStart, digitsBefore = before.slice(0, caret).replace(/[^\d.]/g, "").length;
      const next = groupIN(before); if (next === before) return;
      input.value = next; let seen = 0, pos = 0;
      while (pos < next.length && seen < digitsBefore){ if (/[\d.]/.test(next[pos])) seen++; pos++; }
      try { input.setSelectionRange(pos, pos); } catch (e) { /* not supported */ }
    });
    return input;
  }
  const textInput = (value, ph, attrs) => h("input", Object.assign({ class: "adm-input", placeholder: ph || "", value: value || "" }, attrs || {}));
  const seg = (items, current, on) => { const box = h("div", { class: "fn-seg" }); const paint = () => box.replaceChildren(...items.map(([k, l]) => h("button", { type: "button", class: k === current ? "on" : "", onclick: () => { current = k; on(k); paint(); } }, l))); paint(); return box; };
  const icon = path => svg(path, 18);
  const emptyState = (title, sub, label, on) => h("div", { class: "aw-card aw-empty fn-empty" }, h("b", {}, title), h("p", { class: "aw-sub" }, sub), label ? h("button", { class: "aw-btn primary", onclick: on }, label) : null);

  /* ring + bars (pure SVG / CSS) */
  function ring(frac, big, small){
    const R = 54, C = 2 * Math.PI * R, f = clamp(frac, 0, 1);
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 140 140"); s.setAttribute("class", "fn-ring");
    s.innerHTML = '<circle cx="70" cy="70" r="' + R + '" fill="none" stroke="rgba(17,17,15,.08)" stroke-width="12"/><circle cx="70" cy="70" r="' + R + '" fill="none" stroke="#111" stroke-width="12" stroke-linecap="round" stroke-dasharray="' + (C * f) + ' ' + C + '" transform="rotate(-90 70 70)"/>';
    return h("div", { class: "fn-ringbox" }, s, h("div", { class: "fn-ringtx" }, h("b", {}, big), h("span", {}, small)));
  }
  function stackBar(parts){
    const total = sum(parts.map(p => p.v));
    if (total <= 0) return h("div", { class: "fn-stack empty" });
    return h("div", { class: "fn-stack" }, parts.filter(p => p.v > 0).map(p => h("i", { style: "width:" + (p.v / total * 100) + "%;background:" + p.c + ";", title: p.l + " " + money(p.v) })));
  }

  /* batch switcher shown at the top of every screen */
  let allBatches = true;
  function businessSales(actual) {
    const end = today();
    const entries = [];
    for (const { b, c } of actual) {
      const products = new Map(b.products.map(p => [p.id, p]));
      for (const sale of salesOf(b)) {
        if (sale.status === "pending" || sale.status === "returned") continue;
        const date = String(sale.date || b.startDate).slice(0, 10);
        const product = products.get(sale.productId);
        const qty = Math.max(0, toNum(sale.qty));
        const rate = sale.cod == null || sale.cod === "" ? c.cod : clamp(toNum(sale.cod), 0, 50) / 100;
        entries.push({ date, qty, net: Math.max(0, qty * toNum(sale.price) - toNum(sale.discount)) * (1 - rate),
          key: product?.webId || JSON.stringify([b.id, sale.productId]), name: product?.name || "Unlinked product", batch: b.name });
      }
    }
    const filters = h("div", { class: "fn-seg" }), body = h("div", {});
    function draw(days) {
      filters.replaceChildren(...[[1,"Today"],[7,"7 days"],[30,"30 days"],[0,"All time"]].map(([value,label]) =>
        h("button", { type:"button", class:value === days ? "on" : "", "aria-pressed":String(value === days), onclick:() => draw(value) }, label)));
      const ranked = new Map(), daily = new Map();
      let total = 0, units = 0;
      for (const entry of entries) {
        const age = dayIdx(end) - dayIdx(entry.date);
        if (age < 0 || (days && age >= days)) continue;
        const item = ranked.get(String(entry.key)) || { name:entry.name, net:0, units:0, batches:new Set() };
        item.net += entry.net; item.units += entry.qty; item.batches.add(entry.batch);
        ranked.set(String(entry.key), item);
        daily.set(entry.date, (daily.get(entry.date) || 0) + entry.net);
        total += entry.net; units += entry.qty;
      }
      const dates = [...daily].sort(([a],[b]) => a.localeCompare(b));
      const peak = Math.max(1,...daily.values());
      body.replaceChildren(h("div",{class:"fn-revnum"},money(total)), h("div",{class:"fn-cs"},units + " delivered units"),
        ...[...ranked.values()].sort((a,b) => b.net-a.net).map(p => h("div",{class:"fn-row"},
          h("span",{},p.name,h("small",{style:"display:block"},[...p.batches].join(", ") + " · " + p.units + " units")),h("b",{},money(p.net)))),
        ...(ranked.size ? [] : [h("p",{class:"fn-cs"},"No delivered sales in this period.")]));
      if (days !== 1 && dates.length) {
        const rows = dates.map(([date,value]) => h("div",{class:"fn-row"},h("span",{},niceDate(date)),
          h("meter",{min:0,max:peak,value,style:"flex:1;margin:0 16px","aria-label":"Revenue on "+date}),h("b",{},money(value))));
        body.append(h("details",{},h("summary",{},"Daily revenue"),...rows));
      }
    }
    draw(1);
    return card("Revenue by product","Delivered sales by recorded sale date, after discounts and COD fees.",filters,body);
  }

  function renderAllBatches(root, render){
    const batches = Fin.data.batches.map(b => ({ b, c: compute(b, Fin.data) }));
    const actual = batches.filter(({ b }) => b.status !== "planning");
    const total = key => money(sum(actual.map(({ c }) => c[key])));
    const row = (name, value) => h("div", { class: "fn-row" }, h("span", {}, name), h("b", {}, value));
    const overview = root.id === "view-site-fin";
    const metrics = pairs => h("div", {class:"fn-summary-metrics"}, pairs.map(([label,value]) =>
      h("div", {}, h("span", {}, label), h("strong", {}, value))));
    const cards = batches.map(({ b, c }) => {
      let lines = [row("Revenue", money(c.revenue)), row("Profit so far", money(c.profit)), row("Units left", String(c.remainingUnits))];
      if (overview) lines = [metrics([["Revenue",money(c.revenue)],["Profit so far",money(c.profit)],["Units left",String(c.remainingUnits)]])];
      if (root.id.endsWith("-products")) lines = c.items.map(x => row(x.p.name, x.remaining + " left · " + money(x.planned)));
      if (root.id.endsWith("-costs")) lines = Object.entries(c.cat).map(([k,v]) => row(CATS[k]?.label || k, money(v)));
      if (root.id.endsWith("-sales")) lines = salesOf(b).map(s => row((b.products.find(p => p.id === s.productId)?.name || "Sale") + " × " + s.qty, s.status + " · " + money(s.status === "returned" ? 0 : s.qty * s.price - toNum(s.discount))));
      if (root.id.endsWith("-budget")) lines = [row("Capital", money(c.capital)), row("Goal", money(c.target)), row("Spent", money(c.spent))];
      return card(b.name, b.status === "planning" ? "Estimate" : niceDate(b.startDate), ...lines,
        h("button", { class: "aw-btn small", onclick: async () => { allBatches = false; Fin.data.activeId = b.id; await Fin.save(); render(); } }, "Open batch"));
    });
    const costs = Object.keys(CATS).map(k => ({ l:CATS[k].label, c:COLORS[k], v:sum(actual.map(({c}) => c.cat[k] || 0)) }));
    const count = key => String(sum(actual.map(({c}) => c[key])));
    root.replaceChildren(show(h("div", { "data-enter": "", style:"display:grid;gap:20px;min-width:0" }, batchBar(render),
      overview ? businessSales(actual) : null,
      overview ? card("Combined totals","Excludes planning estimates",metrics([["Revenue",total("revenue")],["Profit so far",total("profit")],["Cash in hand",total("cash")],["Due from couriers",total("pendingNet")],["Units in stock",count("remainingUnits")]]))
        : card("Combined totals","Excludes planning estimates",row("Revenue",total("revenue")),row("Profit so far",total("profit"))),
      overview ? h("div", {class:"fn-overview-pair"}, bestSellersCard(), spendingBreakdown(costs)) : null,
      overview ? salesStatus(actual) : null,
      overview ? combinedMoneyChart(batches) : null,
      overview ? h("div",{class:"fn-batch-cards"}, ...cards) : cards)));
  }

  function spendingBreakdown(costs) {
    const total = sum(costs.map(x => x.v));
    let end = 0;
    const segments = costs.filter(x => x.v > 0).map(x => {
      const start = end;
      end += x.v / total * 100;
      return x.c + " " + start + "% " + end + "%";
    });
    const fill = total > 0 && costs.every(x => x.v >= 0) ? "conic-gradient(" + segments.join(",") + ")" : "#ddd";
    return card("Spending by category", "Across actual batches",
      h("div",{class:"fn-spend-layout"},
        h("div",{class:"fn-spend-ring",style:"background:"+fill}, h("div",{},h("span",{},"Total spent"),h("strong",{},money(total)))),
        h("div",{},costs.map(x => h("div",{class:"fn-spend-key"},h("i",{style:"background:"+x.c}),h("span",{},x.l),h("b",{},money(x.v)),h("small",{},pct(total ? x.v/total*100 : 0)))))));
  }

  function salesStatus(actual) {
    const statuses = [["Delivered","deliveredOrders"],["With courier","pendingOrders"],["Returned","returnedOrders"]]
      .map(([label,key]) => ({label,value:sum(actual.map(({c}) => c[key]))}));
    const total = sum(statuses.map(s => s.value));
    return card("Sales status", total + " sale entries across actual batches",
      h("div", { class: "fn-status-tiles" }, statuses.map(s => {
        const share = total ? s.value / total * 100 : 0;
        return h("div", { class: "fn-status-tile" },
          h("span", { class: "fn-status-name" }, s.label),
          h("strong", {}, String(s.value)),
          h("span", { class: "fn-status-share" }, pct(share)),
          h("i", { class: "fn-status-ring", "aria-hidden": "true", style: "--share:" + share + "%" }));
      })));

  }
  function batchBar(render){
    const d = Fin.data, b = allBatches ? null : Fin.batch();
    const sel = h("select", { class: "adm-input fn-batchsel", "aria-label": "Batch" }, h("option", { value: "__all__", selected: allBatches }, "All batches"), d.batches.map(x => h("option", { value: x.id, selected: !allBatches && x.id === d.activeId }, x.name + (x.status === "planning" ? " (estimate)" : "") + (x.hidden ? " (hidden)" : ""))));
    sel.addEventListener("change", async () => { allBatches = sel.value === "__all__"; if (allBatches){ render(); return; } d.activeId = sel.value; await Fin.save(); render(); });
    return h("div", { class: "fn-bar" },
      d.batches.length ? h("div", { class: "fn-batch" }, h("span", { class: "fn-fl" }, "Batch"), sel) : null,
      b && b.status === "planning" ? h("span", { class: "fn-tag est" }, "Estimate") : null,
      b ? h("span", { class: "aw-sub" }, "Started " + niceDate(b.startDate) + (toNum(b.days) ? " · " + b.days + "-day plan" : "")) : null,
      h("span", { style: "flex:1;" }),
      h("button", { class: "aw-btn small", onclick: () => batchForm(null, render) }, "+ New batch"));
  }
  function needBatch(root, render){
    root.replaceChildren(show(h("div", { "data-enter": "" }, emptyState("Set up your first batch", "A batch is one round of buying and selling: the money you put in, the profit you want, and how many days you give yourself.", "Create batch", () => batchForm(null, render)))));
  }

  /* ---------------- batch form (create / edit goal) ---------------- */
  function batchForm(b, render){
    const { body, foot } = openWide(b ? "Budget & goal" : "New batch");
    const isNew = !b; const src = b || newBatch({ name: Fin.data.batches.length ? "Batch " + (Fin.data.batches.length + 1) : "My first batch" });
    const f = { name: textInput(src.name, "e.g. Eid collection"), capital: numInput(src.capital, "e.g. 100000"), target: numInput(src.target, "e.g. 150000"), days: numInput(src.days, "e.g. 30", { inputmode: "numeric", plain: true }), start: h("input", { class: "adm-input", type: "date", value: src.startDate }),
      ret: numInput(src.returnRate, "5", { plain: true }), cod: numInput(src.codRate, "1", { plain: true }) };
    let alloc = src.allocBy, recover = !!src.recoverSetup, status = src.status || "active", hide = !!src.hidden;
    const hideBox = h("input", { type: "checkbox", checked: hide, style: "width:18px;height:18px;" }); hideBox.addEventListener("change", () => { hide = hideBox.checked; });
    const recoverBox = h("input", { type: "checkbox", checked: recover, style: "width:18px;height:18px;" }); recoverBox.addEventListener("change", () => { recover = recoverBox.checked; });
    body.replaceChildren(
      h("div", { class: "fn-form" },
        fieldRow("Batch name", f.name),
        h("span", { class: "fn-fl" }, "What is this batch"), seg([["active", "Real (money is spent)"], ["planning", "Estimate (just planning)"]], status, k => { status = k; }),
        h("p", { class: "aw-sub", style: "margin-top:-8px;" }, "An estimate lets you try numbers without touching your real store. Change it to Real when you actually buy."),
        h("div", { class: "fn-two" }, fieldRow("Money you put in (৳)", f.capital, "Your capital for this batch"), fieldRow("Money you want to end with (৳)", f.target, "Capital + the profit you aim for")),
        h("div", { class: "fn-two" }, fieldRow("Days to sell everything", f.days, "Used for the daily selling pace"), fieldRow("Start date", f.start)),
        h("div", { class: "fn-two" }, fieldRow("Returns buffer (%)", f.ret, "Share of parcels you expect to come back"), fieldRow("Cash-on-delivery fee (%)", f.cod, "Courier's cut of the cash it collects")),
        fieldRow("Spread shared costs by", seg([["value", "Product value"], ["units", "Units"]], alloc, k => { alloc = k; }), "Shipping uses weight when every product has a weight"),
        h("label", { class: "fn-check" }, recoverBox, h("span", {}, "Recover my before-launch costs (website, database…) in this batch's goal prices")),
        h("label", { class: "fn-check" }, hideBox, h("span", {}, "Hide this batch's products from my Store (the accounts stay exact)")),
        h("p", { class: "aw-sub" }, "You can change all of this later. Costs, products and sales stay.")));
    foot.replaceChildren(
      !isNew && Fin.data.batches.length > 1 ? h("button", { class: "adm-btn adm-btn-ghost", style: "color:var(--alt-bad);", onclick: async () => { if (!confirm("Delete this batch and everything in it?")) return; Fin.data.batches = Fin.data.batches.filter(x => x.id !== b.id); Fin.data = Fin.migrate(Fin.data); await Fin.save(); closeDrawer(); render(); } }, "Delete batch") : h("span", { style: "flex:1;" }),
      h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Cancel"),
      h("button", { class: "adm-btn adm-btn-primary", onclick: async () => {
        const name = f.name.value.trim(); if (!name){ toast("Give the batch a name."); return; }
        Object.assign(src, { name, capital: toNum(f.capital.value), target: toNum(f.target.value), days: Math.max(0, Math.floor(toNum(f.days.value))), startDate: f.start.value || today(), returnRate: clamp(toNum(f.ret.value), 0, 90), codRate: clamp(toNum(f.cod.value), 0, 50), allocBy: alloc, recoverSetup: recover, status, hidden: hide });
        if (isNew){ allBatches = false; Fin.data.batches.push(src); Fin.data.activeId = src.id; }
        await Fin.save(); closeDrawer(); toast(isNew ? "Batch created." : "Saved."); render();
      } }, isNew ? "Create batch" : "Save"));
  }

  /* ================================================================
     MONEY-OVER-TIME CHART (pure SVG): cash in hand day by day, the goal line, and where today's pace is heading
     ================================================================ */
  function timeline(b, c){
    const start = b.startDate || today(), t = today();
    let last = dayIdx(start); const dated = s => (s && /^\d{4}-\d\d-\d\d$/.test(s) ? s : start);
    [...b.expenses, ...salesOf(b)].forEach(e => { last = Math.max(last, dayIdx(dated(e.date))); });
    const s0 = dayIdx(start), end = Math.min(s0 + 400, Math.max(last, dayIdx(t), s0 + 1));
    const n = end - s0 + 1, spend = Array(n).fill(0), rev = Array(n).fill(0), cashRev = Array(n).fill(0), soldCost = Array(n).fill(0), notes = Array.from({ length: n }, () => []);
    const at = date => clamp(dayIdx(dated(date)) - s0, 0, n - 1);
    const cod = clamp(toNum(b.codRate), 0, 50) / 100, prod = new Map(b.products.map(p => [p.id, p]));
    const buy = sum(b.products.map(p => Math.max(0, Math.floor(toNum(p.units))) * toNum(p.unitCost)));
    if (buy > 0) notes[0].push("Bought products " + money(buy) + " (kept as stock)");
    let sunk = 0;   // ads, shipping and other costs: money that is gone, not stock
    for (const e of b.expenses){ const i = at(e.date), v = toNum(e.amount); spend[i] += v; sunk += v; notes[i].push((CATS[e.category] || CATS.other).label + " −" + money(v)); }
    for (const s of salesOf(b)){
      const i = at(s.date), p = prod.get(s.productId), name = (p && p.name) || "Sale", qty = toNum(s.qty);
      if (s.status === "returned"){ const rc = toNum(s.returnCost); spend[i] += rc; notes[i].push("Return cost −" + money(rc)); continue; }
      const sc = s.cod != null && s.cod !== "" ? clamp(toNum(s.cod), 0, 50) / 100 : cod;
      const net = Math.max(0, qty * toNum(s.price) - toNum(s.discount)) * (1 - sc);
      rev[i] += net; soldCost[i] += qty * (p ? toNum(p.unitCost) : 0);
      if (s.status !== "pending") cashRev[i] += net;
      notes[i].push(name + " ×" + qty + " sold +" + money(net) + (s.status === "pending" ? " (with courier)" : ""));
    }
    const cap = toNum(b.capital); let cs = 0, cr = 0, rv = 0, sc2 = 0; const cash = [], worth = [], cumSpend = [], cumSales = [];
    for (let i = 0; i < n; i++){
      cs += spend[i]; cr += cashRev[i]; rv += rev[i]; sc2 += soldCost[i];
      cumSpend.push(cs); cumSales.push(rv);
      cash.push(cap - (i >= 0 ? buy : 0) - cs + cr);
      worth.push(cap - cs + rv - sc2);   // cash + stock at what you paid for it + money still with the courier
    }
    const dayLabel = i => new Date((s0 + i) * 864e5).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
    return { n, s0, worth, cash, cumSpend, cumSales, notes, dayLabel, todayIdx: clamp(dayIdx(t) - s0, 0, n - 1), planDays: Math.floor(toNum(b.days)) };
  }
  /* monotone cubic path: smooth like a curve, never overshoots between points */
  function smoothPath(pts){
    if (pts.length < 2) return "";
    const n = pts.length, dx = [], dy = [], m = [];
    for (let i = 0; i < n - 1; i++){ dx.push(pts[i + 1][0] - pts[i][0]); dy.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0] || 1)); }
    m.push(dy[0]); for (let i = 1; i < n - 1; i++) m.push(dy[i - 1] * dy[i] <= 0 ? 0 : (dy[i - 1] + dy[i]) / 2); m.push(dy[n - 2]);
    for (let i = 0; i < n - 1; i++){ if (dy[i] === 0){ m[i] = 0; m[i + 1] = 0; } else { const a = m[i] / dy[i], bb = m[i + 1] / dy[i], s = a * a + bb * bb; if (s > 9){ const t = 3 / Math.sqrt(s); m[i] = t * a * dy[i]; m[i + 1] = t * bb * dy[i]; } } }
    let d = "M" + pts[0][0] + "," + pts[0][1];
    for (let i = 0; i < n - 1; i++){ const x0 = pts[i][0], y0 = pts[i][1], x1 = pts[i + 1][0], y1 = pts[i + 1][1], h3 = dx[i] / 3; d += " C" + (x0 + h3) + "," + (y0 + m[i] * h3) + " " + (x1 - h3) + "," + (y1 - m[i + 1] * h3) + " " + x1 + "," + y1; }
    return d;
  }
  /* round, easy-to-read axis steps (1,000 / 2,000 / 5,000 / 10,000 …) */
  function niceTicks(lo, hi, count){
    const span = Math.max(1, hi - lo), raw = span / count, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
    const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag, out = [];
    for (let v = Math.floor(lo / step) * step; ; v += step){ out.push(v); if (v >= hi) break; }   // the top tick always covers the biggest value
    return { step, ticks: out };
  }
  const shortMoney = v => (v < 0 ? "−" : "") + "৳" + groupIN(Math.abs(Math.round(v)));   // full Indian grouping, e.g. ৳1,50,000
  function dayByDay(b, c){
    const T = timeline(b, c), W = 820, H = 300, L = 84, R = 16, TOP = 22, BOT = 36, iw = W - L - R, ih = H - TOP - BOT;
    let metric = "worth";
    const host = h("div", { class: "fn-chart" });
    const target = toNum(c.target), capital = toNum(b.capital);
    const endIdx = T.planDays > 0 ? Math.max(T.n - 1, T.planDays - 1) : T.n - 1;
    const stockNow = Math.max(0, T.worth[T.todayIdx] - T.cash[T.todayIdx] - c.pendingNet);
    const endDate = T.dayLabel(endIdx);
    const reached = c.cash >= c.target && c.target > 0;
    function draw(){
      const series = metric === "worth" ? T.worth : metric === "cash" ? T.cash : metric === "sales" ? T.cumSales : T.cumSpend;
      const showFuture = (metric === "worth" || metric === "cash") && T.planDays > 0 && endIdx > T.todayIdx && c.remainingUnits > 0 && isFinite(c.projected);
      const refs = (metric === "worth" || metric === "cash") ? [capital, target].filter(v => v > 0) : [];
      const vals = series.concat(showFuture ? [c.projected] : [], refs, [0]);
      let lo = Math.min(...vals), hi = Math.max(...vals); if (hi === lo) hi = lo + 1;
      const tk = niceTicks(lo < 0 ? lo : 0, hi * 1.04, 4); lo = tk.ticks[0]; hi = tk.ticks[tk.ticks.length - 1];
      const X = i => L + (endIdx ? i / endIdx : 0) * iw, Y = v => TOP + (1 - (v - lo) / (hi - lo)) * ih;
      const pts = series.map((v, i) => [X(i), Y(v)]), line = pts.length > 1 ? smoothPath(pts) : "";
      const area = line ? line + " L" + X(series.length - 1) + "," + Y(Math.max(lo, 0)) + " L" + X(0) + "," + Y(Math.max(lo, 0)) + " Z" : "";
      const grid = tk.ticks.map(v => '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="rgba(17,17,15,.07)"/><text x="' + (L - 10) + '" y="' + (Y(v) + 4) + '" class="fn-ax" text-anchor="end">' + shortMoney(v) + '</text>').join("");
      const xl = []; const want = Math.min(5, endIdx + 1), step = Math.max(1, Math.round(endIdx / Math.max(1, want - 1)));
      for (let i = 0; i <= endIdx; i += step) xl.push('<text x="' + X(i) + '" y="' + (H - 10) + '" class="fn-ax" text-anchor="' + (i === 0 ? "start" : i + step > endIdx ? "end" : "middle") + '">' + T.dayLabel(i) + '</text>');
      const ref = (v, label, color, dash, anchorEnd, below) => v > 0 ? '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + color + '" stroke-width="1.6" stroke-dasharray="' + dash + '"/><text x="' + (anchorEnd ? W - R : L + 6) + '" y="' + (Y(v) + (below ? 17 : -7)) + '" class="fn-ax ref" fill="' + color + '" text-anchor="' + (anchorEnd ? "end" : "start") + '">' + label + '</text>' : "";
      const refSvg = refs.length ? ref(target, "Your goal " + money(target), "#3F8F5F", "6 5", false) + ref(capital, "You started with " + money(capital), "#8a8a8a", "2 4", true, true) : "";
      const lx = X(T.todayIdx), ly = Y(series[T.todayIdx]);
      const proj = showFuture ? '<path d="M' + lx + "," + ly + " L" + X(endIdx) + "," + Y(c.projected) + '" fill="none" stroke="#111" stroke-width="2.2" stroke-dasharray="1 7" stroke-linecap="round"/><circle cx="' + X(endIdx) + '" cy="' + Y(c.projected) + '" r="5.5" fill="#fff" stroke="#111" stroke-width="2.4"/><text x="' + (X(endIdx) - 10) + '" y="' + (Y(c.projected) + (Y(c.projected) < TOP + 34 ? 22 : -12)) + '" class="fn-ax strong" text-anchor="end">≈ ' + money(c.projected) + ' by ' + endDate + '</text>' : "";
      const today = '<circle cx="' + lx + '" cy="' + ly + '" r="5" fill="#111" stroke="#fff" stroke-width="2.5"/><text x="' + lx + '" y="' + (ly > TOP + ih - 24 ? ly - 14 : ly + 22) + '" class="fn-ax strong" text-anchor="' + (lx < L + 40 ? "start" : "middle") + '">Today</text>';
      host.innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" class="fn-chartsvg" role="img" aria-label="Money over time"><defs><linearGradient id="fnfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#111" stop-opacity=".14"/><stop offset="1" stop-color="#111" stop-opacity="0"/></linearGradient></defs>' + grid + refSvg + (area ? '<path d="' + area + '" fill="url(#fnfade)"/>' : "") + (line ? '<path d="' + line + '" fill="none" stroke="#111" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>' : "") + proj + '<line class="fn-cur" x1="0" x2="0" y1="' + TOP + '" y2="' + (H - BOT) + '" stroke="#111" stroke-opacity=".25" style="display:none"/><circle class="fn-dot" r="6" fill="#111" stroke="#fff" stroke-width="3" style="display:none"/>' + today + xl.join("") + '<rect class="fn-hit" x="' + L + '" y="' + TOP + '" width="' + iw + '" height="' + ih + '" fill="transparent"/></svg><div class="fn-tip2" style="display:none"></div>';
      const svgEl = host.querySelector("svg"), cur = host.querySelector(".fn-cur"), dot = host.querySelector(".fn-dot"), tip = host.querySelector(".fn-tip2");
      const labels = { worth: "Your money (cash + stock)", cash: "Cash in hand", sales: "Sales so far", spend: "Spent so far" };
      const move = ev => {
        const r = svgEl.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * W;
        const i = clamp(Math.round((px - L) / iw * endIdx), 0, T.n - 1), x = X(i), y = Y(series[i]);
        cur.setAttribute("x1", x); cur.setAttribute("x2", x); cur.style.display = ""; dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.style.display = "";
        tip.innerHTML = "<b>" + T.dayLabel(i) + "</b><div class='fn-tv'>" + money(series[i]) + "</div><span>" + labels[metric] + "</span>" + (T.notes[i].length ? "<ul>" + T.notes[i].slice(0, 5).map(x => "<li>" + String(x).replace(/[<>&]/g, "") + "</li>").join("") + "</ul>" : "");
        tip.style.display = ""; const left = x / W * r.width; tip.style.left = clamp(left, 100, r.width - 100) + "px"; tip.style.top = Math.max(0, y / H * r.height - tip.offsetHeight - 14) + "px";
      };
      const hit = host.querySelector(".fn-hit"); hit.addEventListener("pointermove", move); hit.addEventListener("pointerdown", move);
      hit.addEventListener("pointerleave", () => { cur.style.display = "none"; dot.style.display = "none"; tip.style.display = "none"; });
      note.textContent = metric === "worth" ? "Cash plus the stock you still hold (at what you paid) plus money coming from couriers. Buying stock does not make this go down; ads, shipping and other costs do." : metric === "cash" ? "Only the money you hold right now. It drops when you buy stock, then comes back as you sell." : metric === "sales" ? "All the money customers have paid you, adding up day by day." : "Everything you have spent so far, adding up day by day.";
    }
    const note = h("p", { class: "fn-chartnote" });
    const segBox = h("div", { class: "fn-seg" }); const paintSeg = () => segBox.replaceChildren(...[["worth", "Your money"], ["cash", "Cash only"], ["sales", "Sales"], ["spend", "Spending"]].map(([k, l]) => h("button", { type: "button", class: k === metric ? "on" : "", onclick: () => { metric = k; paintSeg(); draw(); } }, l)));
    paintSeg(); draw();
    return h("section", { class: "fn-embed" },
      h("div", { class: "fn-ch fn-chhead" }, h("div", {}, h("div", { class: "fn-ct" }, "Day by day"), h("div", { class: "fn-cs" }, "Since " + niceDate(b.startDate))), segBox),
      host, note,
      h("div", { class: "fn-chartkey" }, h("span", {}, h("i", { class: "k1" }), "Your money so far"), h("span", {}, h("i", { class: "k2" }), "Where it is heading if you sell everything"), h("span", {}, h("i", { class: "k3" }), "Your goal")));
  }

  /* ================================================================
     SIMPLE MONEY JOURNEY (the default): one bar from 0 to the biggest number, with three ticks you can read at a glance:
     where you started, where your money is now (cash / stock / on its way), and your goal. The day-by-day line chart
     sits behind a button for when there is enough history to be useful.
     ================================================================ */
  function chartValues(b, c){
    const t = timeline(b, c);
    const worth = t.worth[t.todayIdx];
    return { capital: toNum(b.capital), target: c.target, cash: c.cash, pending: c.pendingNet, worth,
      stock: Math.max(0, worth - c.cash - c.pendingNet), costs: c.spent - c.cat.product,
      projected: c.remainingUnits > 0 && Number.isFinite(c.projected) ? c.projected : worth,
      remainingUnits: c.remainingUnits, revenue: c.revenue,
      endDate: t.dayLabel(Math.max(t.n - 1, t.planDays - 1)) };
  }
  function expandableBatchChart(b, c) {
    const chart = dayByDay(b, c);
    const slot = h("div", {}, chart);
    const expand = h("button", { type: "button", class: "aw-btn small fn-expand-chart", "aria-haspopup": "dialog" }, "Expand chart");
    expand.addEventListener("click", () => {
      const close = h("button", { type: "button", class: "aw-btn small", "aria-label": "Close chart" }, "Close ×");
      const dialog = h("dialog", { class: "fn-chart-dialog", "aria-label": b.name + " day by day" },
        h("div", { class: "fn-dialog-head" }, h("strong", {}, b.name), close), chart);
      close.addEventListener("click", () => dialog.close());
      dialog.addEventListener("close", () => {
        slot.append(chart);
        dialog.remove();
        expand.focus();
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    });
    return card(b.name, b.status === "planning" ? "Estimate" : "", slot, expand);
  }
  function combinedMoneyChart(batches){
    const totals = { capital: 0, target: 0, cash: 0, pending: 0, worth: 0, stock: 0, costs: 0, projected: 0, remainingUnits: 0, revenue: 0 };
    for (const { b, c } of batches){
      const values = chartValues(b, c);
      for (const key of Object.keys(totals)) totals[key] += values[key];
    }
    const estimates = batches.filter(({ b }) => b.status === "planning").length;
    return drawMoneyChart(totals, "All batches · " + batches.length + " batches" + (estimates ? " (including " + estimates + " planning estimates)" : ""),
      () => h("div", {class:"fn-daily-batches"}, ...batches.map(({ b, c }) => expandableBatchChart(b, c))));
  }
  function moneyChart(b, c){
    return drawMoneyChart(chartValues(b, c), "", () => dayByDay(b, c));
  }
  function drawMoneyChart(values, scope, dailyView){
    const { capital, target, cash, pending, worth, stock, projected, endDate } = values;
    const peak = Math.max(capital, target, worth, projected, 1) * 1.06;
    const P = v => clamp(v / peak * 100, 0, 100);
    const delta = worth - capital, up = delta >= 0;
    const onTrack = target > 0 && projected >= target;

    const seg = (v, cls, label) => v > 0 ? h("i", { class: "fn-jseg " + cls, style: "width:" + (v / Math.max(worth, 1) * 100) + "%;", title: label + " " + money(v) }) : null;
    const track = h("div", { class: "fn-jtrack" },
      h("div", { class: "fn-jfill", style: "width:" + P(Math.max(worth, 0)) + "%;" }, seg(cash, "cash", "Cash"), seg(stock, "stock", "Stock"), seg(pending, "way", "On its way")),
      projected > worth ? h("div", { class: "fn-jfuture", style: "left:" + P(worth) + "%;width:" + (P(projected) - P(worth)) + "%;" }) : null,
      capital > 0 ? h("div", { class: "fn-jtick start", style: "left:" + P(capital) + "%;" }) : null,
      target > 0 ? h("div", { class: "fn-jtick goal", style: "left:" + P(target) + "%;" }) : null,
      projected > worth ? h("div", { class: "fn-jend", style: "left:" + P(projected) + "%;" }) : null);
    /* labels: the goal sits above the bar; the other two sit below it (on a second row when they would touch) */
    const lab = (pos, row, cls, small, big) => h("div", { class: "fn-jlab " + cls + " " + row + (pos > 80 ? " rt" : pos < 14 ? " lt" : ""), style: "left:" + pos + "%;" }, h("span", {}, small), h("b", {}, big));
    const closeToEnd = projected > worth && Math.abs(P(projected) - P(capital)) < 26;
    const above = h("div", { class: "fn-jlabs up" }, target > 0 ? lab(P(target), "up", "goal", "Your goal", money(target)) : null);
    const below = h("div", { class: "fn-jlabs down" + (closeToEnd ? " two" : "") },
      capital > 0 ? lab(P(capital), "row1", "start", "You started with", money(capital)) : null,
      projected > worth ? lab(P(projected), closeToEnd ? "row2" : "row1", "end", endDate ? "Expected by " + endDate : "Projected total", "≈ " + money(projected)) : null);

    const chip = (cls, label, v, hint) => h("div", { class: "fn-jchip" }, h("i", { class: cls }), h("div", {}, h("span", {}, label), h("b", {}, money(v)), hint ? h("em", {}, hint) : null));
    const parts = h("div", { class: "fn-jchips" },
      chip("cash", "Cash in hand", cash, "money you can spend"),
      chip("stock", "Stock", stock, "unsold goods, at what you paid"),
      chip("way", "On its way", pending, "parcels with the courier"),
      chip("gone", "Costs so far", values.costs, "ads, shipping, etc."));

    const verdict = target <= 0 ? "Set a goal in Budget & goal to see if you are on track."
      : worth >= target && values.remainingUnits === 0 ? "You have reached your goal."
      : onTrack ? "On track: selling everything at today's prices reaches your goal."
      : "Short of the goal by about " + money(target - projected) + " at today's prices. Raise prices or cut costs.";

    const daily = h("div", { class: "fn-jdaily", style: scope ? "" : "display:none;" });
    let opened = Boolean(scope);
    if (opened) daily.appendChild(dailyView());
    const toggle = h("button", { type: "button", class: "aw-btn small", onclick: () => {
      opened = !opened;
      if (opened && !daily.firstChild) daily.appendChild(dailyView());
      daily.style.display = opened ? "" : "none"; toggle.textContent = opened ? "Hide day by day" : "Show day by day";
    } }, opened ? "Hide day by day" : "Show day by day");

    return h("section", { class: "aw-card fn-card fn-wide" },
      h("div", { class: "fn-ch" }, h("div", { class: "fn-ct" }, scope || "Is my money growing?"), h("div", { class: "fn-cs" }, "Your money = cash + stock + money still coming from couriers")),
      h("div", { class: "fn-jhead" },
        h("div", {}, h("span", { class: "fn-l" }, "Your money now"), h("div", { class: "fn-jbig" }, money(worth))),
        h("span", { class: "fn-jdelta " + (up ? "up" : "down") }, (up ? "▲ " : "▼ ") + money(Math.abs(delta)) + (up ? " above" : " below") + " what you started with"),
        h("span", { class: "fn-jverdict " + (target > 0 ? (onTrack ? "good" : "bad") : "") }, verdict)),
      h("div", { class: "fn-jwrap" }, above, track, below),
      parts, scope ? h("div", {style:"margin-top:12px"}, chip("cash", "Total sales received", values.revenue, "Already included in cash")) : null,
      h("div", { class: "fn-jfoot" }, toggle), daily);
  }

  /* ================================================================
     SALES OVER TIME: smooth area of the running total with the daily sales as soft bars underneath, a crosshair with a
     tooltip, and a 7 days / 30 days / all time switch. The headline compares with the period before it.
     ================================================================ */
  function revenueChart(b, c){
    const T = timeline(b, c), W = 820, H = 330, L = 82, R = 16, TOP = 18, BOT = 36, iw = W - L - R, ih = H - TOP - BOT;
    const daily = T.cumSales.map((v, i) => v - (i ? T.cumSales[i - 1] : 0)), end = T.todayIdx;
    const totalAll = T.cumSales[end] || 0;
    let range = end >= 14 ? 30 : 0;   // young batch: show everything
    const host = h("div", { class: "fn-chart" }), num = h("div", { class: "fn-revnum" }), delta = h("span", { class: "fn-revdelta" }), sub = h("div", { class: "fn-cs" });
    const GREEN = "#2f9e6b";
    function draw(){
      const start = range ? Math.max(0, end - range + 1) : 0, n = end - start + 1, base = start ? T.cumSales[start - 1] : 0;
      const run = []; for (let i = start; i <= end; i++) run.push(T.cumSales[i] - base);
      const total = run[run.length - 1] || 0;
      num.textContent = money(total);
      let pctTxt = "";
      if (range && start - range >= 0){
        const prev = T.cumSales[start - 1] - (start - range > 0 ? T.cumSales[start - range - 1] : 0);
        if (prev > 0){ const p = (total - prev) / prev * 100; delta.className = "fn-revdelta " + (p >= 0 ? "up" : "down"); pctTxt = (p >= 0 ? "+" : "−") + Math.abs(p).toFixed(1) + "% vs the " + range + " days before"; }
      }
      delta.textContent = pctTxt; delta.style.display = pctTxt ? "" : "none";
      sub.textContent = range ? "Last " + range + " days" : "Since " + niceDate(b.startDate);
      if (totalAll <= 0 || n < 2){
        host.innerHTML = '<div class="fn-revempty"><b>' + (totalAll <= 0 ? "No sales yet" : "The chart starts on the second day") + '</b><span>' + (totalAll <= 0 ? "Website orders of linked products, and sales you add yourself, draw this line." : "Come back tomorrow.") + '</span></div>';
        return;
      }
      let hi = Math.max(...run, 1) * 1.08; const tk = niceTicks(0, hi, 4); hi = tk.ticks[tk.ticks.length - 1];
      const X = i => L + i / (n - 1) * iw, Y = v => TOP + (1 - v / hi) * ih;
      const pts = run.map((v, i) => [X(i), Y(v)]), line = smoothPath(pts), area = line + " L" + X(n - 1) + "," + Y(0) + " L" + X(0) + "," + Y(0) + " Z";
      const maxDay = Math.max(1, ...daily.slice(start, end + 1)), bw = Math.max(2, Math.min(18, iw / n * .5));
      const bars = daily.slice(start, end + 1).map((v, i) => v > 0 ? '<rect x="' + (X(i) - bw / 2) + '" y="' + (Y(0) - v / maxDay * ih * .24) + '" width="' + bw + '" height="' + (v / maxDay * ih * .24) + '" rx="' + Math.min(4, bw / 2) + '" fill="' + GREEN + '" opacity=".22"/>' : "").join("");
      const grid = tk.ticks.map(v => '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="rgba(17,17,15,.07)" stroke-dasharray="3 6"/><text x="' + (L - 12) + '" y="' + (Y(v) + 4) + '" class="fn-ax" text-anchor="end">' + shortMoney(v) + '</text>').join("");
      const step = Math.max(1, Math.round((n - 1) / 5)), xl = []; for (let i = 0; i < n; i += step) xl.push('<text x="' + X(i) + '" y="' + (H - 10) + '" class="fn-ax" text-anchor="' + (i === 0 ? "start" : i + step > n - 1 ? "end" : "middle") + '">' + T.dayLabel(start + i) + '</text>');
      host.innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" class="fn-chartsvg" role="img" aria-label="Sales over time"><defs><linearGradient id="fnrev" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + GREEN + '" stop-opacity=".30"/><stop offset="1" stop-color="' + GREEN + '" stop-opacity="0"/></linearGradient></defs>' + grid + bars + '<path d="' + area + '" fill="url(#fnrev)"/><path d="' + line + '" fill="none" stroke="' + GREEN + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="' + X(n - 1) + '" cy="' + Y(total) + '" r="5" fill="#fff" stroke="' + GREEN + '" stroke-width="3"/>' + xl.join("") + '<line class="fn-cur" x1="0" x2="0" y1="' + TOP + '" y2="' + (H - BOT) + '" stroke="' + GREEN + '" stroke-opacity=".5" style="display:none"/><circle class="fn-dot" r="6.5" fill="' + GREEN + '" stroke="#fff" stroke-width="3" style="display:none"/><rect class="fn-hit" x="' + L + '" y="' + TOP + '" width="' + iw + '" height="' + ih + '" fill="transparent"/></svg><div class="fn-tip2 light" style="display:none"></div>';
      const svgEl = host.querySelector("svg"), cur = host.querySelector(".fn-cur"), dot = host.querySelector(".fn-dot"), tip = host.querySelector(".fn-tip2"), hit = host.querySelector(".fn-hit");
      const move = ev => {
        const r = svgEl.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * W, i = clamp(Math.round((px - L) / iw * (n - 1)), 0, n - 1), x = X(i), y = Y(run[i]);
        cur.setAttribute("x1", x); cur.setAttribute("x2", x); cur.style.display = ""; dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.style.display = "";
        tip.innerHTML = "<b>" + T.dayLabel(start + i) + "</b><div class='fn-trow'><span>Sales that day</span><i>" + money(daily[start + i]) + "</i></div><div class='fn-trow'><span>Total so far</span><i>" + money(run[i]) + "</i></div>" + (T.notes[start + i].filter(x => /sold/.test(x)).length ? "<ul>" + T.notes[start + i].filter(x => /sold/.test(x)).slice(0, 4).map(x => "<li>" + String(x).replace(/[<>&]/g, "") + "</li>").join("") + "</ul>" : "");
        tip.style.display = ""; tip.style.left = clamp(x / W * r.width, 110, r.width - 110) + "px"; tip.style.top = Math.max(0, y / H * r.height - tip.offsetHeight - 16) + "px";
      };
      hit.addEventListener("pointermove", move); hit.addEventListener("pointerdown", move);
      hit.addEventListener("pointerleave", () => { cur.style.display = "none"; dot.style.display = "none"; tip.style.display = "none"; });
    }
    const segBox = h("div", { class: "fn-seg" });
    const paintSeg = () => segBox.replaceChildren(...[[7, "7 days"], [30, "30 days"], [0, "All time"]].map(([k, l]) => h("button", { type: "button", class: k === range ? "on" : "", onclick: () => { range = k; paintSeg(); draw(); } }, l)));
    paintSeg(); draw();
    return h("section", { class: "aw-card fn-card fn-wide fn-rev" },
      h("div", { class: "fn-ch fn-chhead" }, h("div", {}, h("div", { class: "fn-ct" }, "Sales over time"), sub), segBox),
      h("div", { class: "fn-revhead" }, num, delta),
      host);
  }

  /* ================================================================
     BEST SELLERS OVERALL: the same smooth green chart as "Last 14 days", drawn from units sold per day across every real
     batch. A sentence on top says which product sells the most; the tooltip shows which product led on each day.
     ================================================================ */
  function bestSellersCard(){
    const GREEN = "#2f9e6b", W = 820, H = 300, L = 40, R = 16, TOP = 18, BOT = 34, iw = W - L - R, ih = H - TOP - BOT;
    const names = new Map(), totals = new Map(), byDay = new Map();
    for (const bb of Fin.data.batches.filter(x => x.status !== "planning")){
      const prod = new Map(bb.products.map(p => [p.id, p]));
      for (const s of salesOf(bb)){
        if (s.status === "returned") continue;
        const p = prod.get(s.productId); if (!p) continue;
        const key = String(p.webId || p.name.toLowerCase()), qty = toNum(s.qty), rev = Math.max(0, qty * toNum(s.price) - toNum(s.discount));
        names.set(key, p.name);
        const t = totals.get(key) || { units: 0, revenue: 0, batches: new Set() }; t.units += qty; t.revenue += rev; t.batches.add(bb.name); totals.set(key, t);
        const d = String(s.date || "").slice(0, 10); if (!byDay.has(d)) byDay.set(d, new Map());
        byDay.get(d).set(key, (byDay.get(d).get(key) || 0) + qty);
      }
    }
    const ranked = [...totals.entries()].map(([k, t]) => ({ key: k, name: names.get(k), units: t.units, revenue: t.revenue, batches: [...t.batches] })).sort((a, b) => b.units - a.units);
    const sold = sum(ranked.map(r => r.units));
    let range = 14;
    const host = h("div", { class: "fn-chart" });
    const words = h("p", { class: "fn-words" });
    if (!ranked.length) words.textContent = "Nothing sold yet. Website orders of linked products and sales you add yourself show up here, and this says which product sells the most.";
    else {
      const top = ranked[0], pctTop = Math.round(top.units / Math.max(1, sold) * 100);
      words.append(h("b", {}, top.name), " sells the most: ", h("b", {}, top.units + " of " + sold + " units"), " (" + pctTop + "%), earning " + money(top.revenue) + (top.batches.length ? " from " + top.batches.join(" and ") : "") + ".",
        ranked[1] ? " Next: " + ranked.slice(1, 3).map(r => r.name + " (" + r.units + ")").join(", ") + "." : "");
    }
    const iso = o => { const d = new Date(Date.now() - o * 864e5); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
    function draw(){
      if (!ranked.length){ host.innerHTML = '<div class="fn-revempty"><b>No sales yet</b><span>The chart fills in as products sell.</span></div>'; return; }
      const days = []; for (let i = range - 1; i >= 0; i--){ const d = iso(i), m = byDay.get(d) || new Map(), list = [...m.entries()].sort((a, b) => b[1] - a[1]); days.push({ d, label: new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "numeric", day: "2-digit" }), units: sum([...m.values()]), list }); }
      const n = days.length, vals = days.map(x => x.units), topV = Math.max(...vals, 4) * 1.1, tk = niceTicks(0, topV, 4), hi = tk.ticks[tk.ticks.length - 1];
      const X = i => L + i / (n - 1) * iw, Y = v => TOP + (1 - v / hi) * ih, pts = vals.map((v, i) => [X(i), Y(v)]), line = smoothPath(pts), area = line + " L" + X(n - 1) + "," + Y(0) + " L" + X(0) + "," + Y(0) + " Z";
      const grid = tk.ticks.map(v => '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="rgba(17,17,15,.07)" stroke-dasharray="3 6"/><text x="' + (L - 12) + '" y="' + (Y(v) + 4) + '" class="fn-ax" text-anchor="end">' + Math.round(v) + '</text>').join("");
      const xl = [0, Math.round((n - 1) / 3), Math.round(2 * (n - 1) / 3), n - 1].map((i, k) => '<text x="' + X(i) + '" y="' + (H - 10) + '" class="fn-ax" text-anchor="' + (k === 0 ? "start" : k === 3 ? "end" : "middle") + '">' + days[i].label + '</text>').join("");
      const dots = pts.map((p, i) => vals[i] > 0 ? '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3.4" fill="#fff" stroke="' + GREEN + '" stroke-width="2"/>' : "").join("");
      host.innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" class="fn-chartsvg" role="img" aria-label="Units sold per day"><defs><linearGradient id="fnbs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + GREEN + '" stop-opacity=".28"/><stop offset="1" stop-color="' + GREEN + '" stop-opacity="0"/></linearGradient></defs>' + grid + '<path d="' + area + '" fill="url(#fnbs)"/><path d="' + line + '" fill="none" stroke="' + GREEN + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' + dots + xl +
        '<line class="fn-cur" x1="0" x2="0" y1="' + TOP + '" y2="' + (H - BOT) + '" stroke="' + GREEN + '" stroke-opacity=".5" style="display:none"/><circle class="fn-dot" r="6.5" fill="' + GREEN + '" stroke="#fff" stroke-width="3" style="display:none"/><rect class="fn-hit" x="' + L + '" y="' + TOP + '" width="' + iw + '" height="' + ih + '" fill="transparent"/></svg><div class="fn-tip2 light" style="display:none"></div>';
      const svgEl = host.querySelector("svg"), cur = host.querySelector(".fn-cur"), dot = host.querySelector(".fn-dot"), tip = host.querySelector(".fn-tip2"), hit = host.querySelector(".fn-hit");
      const move = ev => {
        const r = svgEl.getBoundingClientRect(), px = (ev.clientX - r.left) / r.width * W, i = clamp(Math.round((px - L) / iw * (n - 1)), 0, n - 1), x = X(i), y = Y(vals[i]), dd = days[i];
        cur.setAttribute("x1", x); cur.setAttribute("x2", x); cur.style.display = ""; dot.setAttribute("cx", x); dot.setAttribute("cy", y); dot.style.display = "";
        const esc = t => String(t).replace(/[<>&]/g, "");
        tip.innerHTML = "<b>" + dd.label + "</b><div class='fn-tv' style='font-family:Space Grotesk,sans-serif;font-size:20px;font-weight:600;margin-top:2px'>" + dd.units + (dd.units === 1 ? " unit sold" : " units sold") + "</div>" +
          (dd.list.length ? "<div class='fn-trow'><span>Top seller</span><i>" + esc(names.get(dd.list[0][0])) + "</i></div>" + (dd.list.length > 1 ? "<ul>" + dd.list.slice(0, 4).map(([k, q]) => "<li>" + esc(names.get(k)) + " ×" + q + "</li>").join("") + "</ul>" : "") : "<div class='fn-trow'><span>No sales this day</span></div>");
        tip.style.display = ""; tip.style.left = clamp(x / W * r.width, 110, r.width - 110) + "px"; tip.style.top = Math.max(0, y / H * r.height - tip.offsetHeight - 16) + "px";
      };
      hit.addEventListener("pointermove", move); hit.addEventListener("pointerdown", move);
      hit.addEventListener("pointerleave", () => { cur.style.display = "none"; dot.style.display = "none"; tip.style.display = "none"; });
    }
    const segBox = h("div", { class: "fn-seg" });
    const paintSeg = () => segBox.replaceChildren(...[[14, "14 days"], [30, "30 days"]].map(([k, l]) => h("button", { type: "button", class: k === range ? "on" : "", onclick: () => { range = k; paintSeg(); draw(); } }, l)));
    paintSeg(); draw();
    const ranks = ranked.length ? h("div", { class: "fn-rankline" }, ranked.slice(0, 4).map((r, i) => h("span", { class: i === 0 ? "top" : "" }, h("em", {}, String(i + 1)), r.name, h("b", {}, r.units + " sold")))) : null;
    return h("section", { class: "aw-card fn-card" },
      h("div", { class: "fn-ch fn-chhead" }, h("div", {}, h("div", { class: "fn-ct" }, "Best sellers overall"), h("div", { class: "fn-cs" }, "Delivered and pending units across actual batches; amounts before COD fees")), ranked.length ? segBox : null),
      words, host, ranks);
  }

  /* ================================================================
     OVERVIEW
     ================================================================ */
  REGISTER("site-fin", "Finance", async function render(){
    const root = $("#view-site-fin"); if (!await ready(root, render)) return;
    if (allBatches && Fin.data.batches.length) return renderAllBatches(root, render);
    const b = Fin.batch(); if (!b) return needBatch(root, render);
    const c = compute(b, Fin.data), p = pace(b, c), tips = insights(b, c, Fin.data);
    const progress = c.target > 0 ? (c.cash + c.pendingNet) / c.target : 0;
    const act = budgetActual(c);
    const goalCard = card("Your goal", c.target > 0 ? "End with " + money(c.target) + (c.target !== c.baseTarget ? " (includes " + money(c.setup) + " setup costs)" : "") : "Set a goal in Budget & goal",
      h("div", { class: "fn-goal" },
        ring(Math.max(0, progress), pct(Math.max(0, progress) * 100), "of goal"),
        h("div", { class: "fn-goaltx" },
          h("div", { class: "fn-row" }, h("span", {}, "Cash in hand"), h("b", {}, money(c.cash))),
          h("div", { class: "fn-row" }, h("span", {}, "Coming from couriers"), h("b", {}, money(c.pendingNet))),
          h("div", { class: "fn-row" }, h("span", {}, "Stock still to sell"), h("b", {}, money(c.stockValue) + " cost")),
          h("div", { class: "fn-row hl" }, h("span", {}, "Projected at end"), h("b", {}, money(c.projected))),
          c.target > 0 ? h("div", { class: "fn-gap " + (c.gap > 1 ? "bad" : "good") }, c.gap > 1 ? "Short by " + money(c.gap) + " at current prices" : "On track to reach the goal") : null)));
    const spendCard = card("Where your money went", c.spent > 0 ? money(c.spent) + " of " + money(c.capital) + " spent" : "Nothing spent yet",
      stackBar(Object.keys(CATS).map(k => ({ l: CATS[k].label, v: c.cat[k], c: COLORS[k] }))),
      h("div", { class: "fn-legend" }, Object.keys(CATS).filter(k => c.cat[k] > 0).map(k => h("div", { class: "fn-lg" }, h("i", { style: "background:" + COLORS[k] }), h("span", { class: "fn-lgl" }, ico(CATS[k].icon, 16), CATS[k].label), h("b", {}, money(c.cat[k])), h("em", {}, c.spent ? pct(c.cat[k] / c.spent * 100) : "")))));
    /* best sellers: this batch, and every real batch together */
    const bestRows = items => items.filter(r => r.units > 0).sort((x, y) => y.units - x.units).slice(0, 6);
    const here = bestRows(c.items.map(x => ({ name: x.p.name, units: x.delivered + x.pending, revenue: x.revenue + x.pendingNet, batch: "" })));
    const overall = (() => { const m = new Map(); for (const bb of Fin.data.batches.filter(x => x.status !== "planning")){ const cc = compute(bb, Fin.data); for (const x of cc.items){ const k = String(x.p.webId || x.p.name.toLowerCase()); const r = m.get(k) || { name: x.p.name, units: 0, revenue: 0, batches: [] }; r.units += x.delivered + x.pending; r.revenue += x.revenue + x.pendingNet; if (x.delivered + x.pending > 0 && !r.batches.includes(bb.name)) r.batches.push(bb.name); m.set(k, r); } } return bestRows([...m.values()].map(r => ({ name: r.name, units: r.units, revenue: r.revenue, batch: r.batches.join(" · ") }))); })();
    const sellersCard = (title, sub, rows) => card(title, sub, rows.length ? h("div", { class: "fn-top" }, rows.map((r, i) => h("div", { class: "fn-toprow" }, h("span", { class: "fn-rank" }, String(i + 1)), h("div", { class: "fn-topbody" }, h("div", { class: "fn-toptop" }, h("b", {}, r.name), h("span", {}, r.units + " sold · " + money(r.revenue))), h("div", { class: "fn-prog" }, h("i", { style: "width:" + (r.units / rows[0].units * 100) + "%;" })), r.batch ? h("em", {}, r.batch) : null)))) : h("p", { class: "aw-sub" }, "Nothing sold yet. Website orders of linked products show up here by themselves."));
    const hereCard = sellersCard("Best sellers in " + b.name, "Which product sells most in this batch", here);
    const allCard = bestSellersCard();
    root.replaceChildren(show(h("div", { "data-enter": "" },
      batchBar(render),
      h("div", { class: "fn-stats" },
        stat("Cash in hand", money(c.cash), "capital left + sales received", "dark"),
        stat("Spent", money(c.spent), c.capital ? pct(c.spent / c.capital * 100) + " of capital" : ""),
        stat("Sales received", money(c.revenue), c.deliveredOrders + " delivered orders"),
        stat("Profit so far", money(c.profit), "sales − cost of what sold", c.profit < 0 ? "bad" : "")),
      moneyChart(b, c),
      revenueChart(b, c),
      h("div", { class: "fn-grid" }, h("div", { class: "fn-col" }, goalCard, spendCard), h("div", { class: "fn-col" }, hereCard, allCard)))));
  });

  /* ================================================================
     PRODUCTS
     ================================================================ */
  REGISTER("site-fin-products", "Products & prices", async function render(){
    const root = $("#view-site-fin-products"); if (!await ready(root, render)) return;
    if (allBatches && Fin.data.batches.length) return renderAllBatches(root, render);
    const b = Fin.batch(); if (!b) return needBatch(root, render);
    const c = compute(b, Fin.data);
    const rows = c.items.map(x => {
      const parts = Object.keys(CATS).map(k => ({ l: CATS[k].label, v: x.byCat[k] || 0, c: COLORS[k] }));
      const status = x.myPrice > 0 ? (x.myPrice < x.breakeven ? "bad" : x.myPrice < x.goalPrice ? "warn" : "good") : "";
      return h("article", { class: "aw-card fn-prod" + (x.p.hidden ? " dim" : "") },
        h("div", { class: "fn-ph" }, h("div", {}, h("b", { class: "fn-pn" }, x.p.name, x.p.webId ? h("span", { class: "fn-tag real" }, "Website linked") : null, x.p.hidden ? h("span", { class: "fn-tag" }, "Hidden from store") : null), h("span", { class: "aw-sub" }, x.units + " units · " + x.delivered + " sold · " + x.pending + " with courier · " + x.remaining + " left")),
          h("button", { class: "aw-btn small", onclick: () => productForm(x.p, render) }, "Edit")),
        x.p.webId ? (() => { const w = (Fin.webProducts || []).find(q => String(q.id) === String(x.p.webId)); return w ? h("div", { class: "fn-onweb" }, h("span", {}, "On your website now"), h("b", {}, w.salePrice ? money(w.salePrice) : money(w.price)), w.salePrice ? h("s", {}, money(w.price)) : null, h("span", {}, w.stock + " in stock")) : null; })() : null,
        stackBar(parts),
        h("div", { class: "fn-pgrid" },
          h("div", {}, h("span", { class: "fn-l" }, "Real cost of 1"), h("b", {}, money(x.unit))),
          h("div", {}, h("span", { class: "fn-l" }, "Break-even price"), h("b", {}, money(ceil10(x.breakeven)))),
          h("div", { class: "fn-goalp" }, h("span", { class: "fn-l" }, "Sell at this to reach goal"), h("b", {}, money(x.goalPrice))),
          h("div", { class: status }, h("span", { class: "fn-l" }, "Your price"), h("b", {}, x.myPrice > 0 ? money(x.myPrice) : "not set")),
          h("div", {}, h("span", { class: "fn-l" }, "Profit on 1"), h("b", { class: x.unitProfit < 0 ? "neg" : "" }, money(x.unitProfit))),
          h("div", {}, h("span", { class: "fn-l" }, "Profit so far"), h("b", { class: x.profit < 0 ? "neg" : "" }, money(x.profit)))));
    });
    root.replaceChildren(show(h("div", { "data-enter": "" }, batchBar(render),
      h("div", { class: "fn-head" }, h("p", { class: "aw-sub" }, "Every cost is spread over your products, so you see what one unit really cost you and the price each product must sell at to reach your goal."), h("button", { class: "aw-btn primary", onclick: () => productForm(null, render) }, "+ Add a product")),
      rows.length ? h("div", { class: "fn-prods" }, rows) : emptyState("No products yet", "Add what you bought: the name, how many units and what each one cost.", "Add a product", () => productForm(null, render)))));
  });
  function productForm(p, render){
    const b = Fin.batch(), isNew = !p, src = p || { id: uid(), name: "", units: 0, unitCost: 0, weight: 0, myPrice: 0 };
    const { body, foot } = openWide(isNew ? "Add a product" : "Edit product");
    const f = { name: textInput(src.name, "e.g. Aura Headphones"), units: numInput(src.units, "e.g. 50", { inputmode: "numeric" }), cost: numInput(src.unitCost, "e.g. 1200"), weight: numInput(src.weight, "kg, optional", { plain: true }), price: numInput(src.myPrice, "leave blank to use the goal price") };
    let photo = src.img || null;
    const photoInput = SERVER ? AdminKit.imageField({ value: photo, size: "sq", maxSide: 1600,
      resetLabel: "Remove photo", onChange: value => { photo = value; } }) : null;
    let hideP = !!src.hidden;
    const linkSel = h("select", { class: "adm-input" }, h("option", { value: "" }, "Not linked (I type sales myself)"));
    if (SERVER){
      const option = h("option", { value: "create-or-link" }, "Add to Products (or link a matching name)");
      linkSel.prepend(option);
      if (isNew) linkSel.value = option.value;
    }
    const pickSel = h("select", { class: "adm-input" }, h("option", { value: "" }, "— or pick one of your website products —"));
    (async () => { try { const list = Fin.webProducts.length ? Fin.webProducts : await AdminKit.loadProducts(); list.forEach(w => { linkSel.append(h("option", { value: String(w.id), selected: String(w.id) === String(src.webId) }, w.name)); pickSel.append(h("option", { value: String(w.id) }, w.name + " · " + money(w.salePrice || w.price))); }); } catch (e) { /* website products unavailable */ } })();
    pickSel.addEventListener("change", () => { const w = (Fin.webProducts || []).find(x => String(x.id) === pickSel.value); if (!w) return; f.name.value = w.name; linkSel.value = String(w.id); if (!toNum(f.price.value)) f.price.value = groupIN(String(w.salePrice || w.price)); });
    const hidePBox = h("input", { type: "checkbox", checked: hideP, style: "width:18px;height:18px;" }); hidePBox.addEventListener("change", () => { hideP = hidePBox.checked; });
    const out = h("div", { class: "fn-preview" });
    const live = () => { const u = toNum(f.units.value), cst = toNum(f.cost.value); out.replaceChildren(h("span", {}, "Buying cost: "), h("b", {}, money(u * cst)), h("span", { class: "aw-sub" }, " · shipping, ads and other costs are added automatically from the Costs screen")); };
    [f.units, f.cost].forEach(i => i.addEventListener("input", live)); live();
    body.replaceChildren(h("div", { class: "fn-form" }, isNew ? fieldRow("Start from your website", pickSel, "Fills in the name and links the product, so you do not type it twice") : null, fieldRow("Product name", f.name),
      photoInput ? h("div", { class: "fn-f" }, h("span", { class: "fn-fl" }, "Product photo (optional)"), photoInput, h("span", { class: "fn-fh" }, "Used for new catalog listings. Manage existing listing photos in Products.")) : null,
      h("div", { class: "fn-two" }, fieldRow("Units bought", f.units), fieldRow("Price paid per unit (৳)", f.cost)),
      out,
      h("div", { class: "fn-two" }, fieldRow("Weight per unit (kg)", f.weight, "Optional. Used to share shipping fairly"), fieldRow("Your selling price (৳)", f.price, "Optional. Leave blank to use the goal price")),
      fieldRow("Website product", linkSel, "New listings start hidden. A unique matching name links the existing listing and preserves its price and stock."),
      h("label", { class: "fn-check" }, hidePBox, h("span", {}, "Hide from my Store (it still counts in the accounts)"))));
    foot.replaceChildren(
      !isNew ? h("button", { class: "adm-btn adm-btn-ghost", style: "color:var(--alt-bad);", onclick: async () => { if (!confirm("Delete this product? Its sales and costs stay but lose the product link.")) return; b.products = b.products.filter(x => x.id !== src.id); b.expenses.forEach(e => { if (e.productId === src.id) e.productId = ""; }); b.sales = b.sales.filter(s => s.productId !== src.id); await Fin.save(); closeDrawer(); render(); } }, "Delete") : h("span", { style: "flex:1;" }),
      h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Cancel"),
      h("button", { class: "adm-btn adm-btn-primary", onclick: async () => {
        const name = f.name.value.trim(); if (!name){ toast("Give the product a name."); return; }
        if (photoInput?.classList.contains("loading")){ toast("Wait for the photo upload to finish."); return; }
        const original = { ...src };
        const sync = SERVER && linkSel.value === "create-or-link";
        Object.assign(src, { name, img: photo, units: Math.max(0, Math.floor(toNum(f.units.value))), unitCost: toNum(f.cost.value), weight: toNum(f.weight.value), myPrice: toNum(f.price.value), hidden: hideP, webId: sync ? "" : linkSel.value });
        if (isNew) b.products.push(src);
        const price = sync ? compute(b, Fin.data).items.find(x => x.p.id === src.id).planned : 0;
        const button = foot.querySelector(".adm-btn-primary");
        button.disabled = true;
        const saved = await Fin.save(sync ? { batchId: b.id, id: src.id, price } : undefined);
        button.disabled = false;
        if (saved === false){
          if (isNew) b.products = b.products.filter(item => item !== src);
          else Object.assign(src, original);
          if (Fin.batch() !== b){ closeDrawer(); render(); }
          return;
        }
        closeDrawer(); toast("Saved."); render();
      } }, "Save"));
  }

  /* ================================================================
     COSTS
     ================================================================ */
  REGISTER("site-fin-costs", "Costs", async function render(){
    const root = $("#view-site-fin-costs"); if (!await ready(root, render)) return;
    if (allBatches && Fin.data.batches.length) return renderAllBatches(root, render);
    const b = Fin.batch(); if (!b) return needBatch(root, render);
    const c = compute(b, Fin.data), st = render.state || (render.state = { f: "all" });
    const names = new Map(b.products.map(p => [p.id, p.name]));
    const chips = h("div", { class: "chips" }, [["all", "All", c.spent]].concat(Object.keys(CATS).filter(k => k !== "returns" && k !== "product").map(k => [k, CATS[k].label, c.cat[k]])).map(([k, l, v]) => h("button", { class: "aw-chip" + (st.f === k ? " on" : ""), onclick: () => { st.f = k; render(); } }, l, h("span", { class: "n" }, money(v)))));
    const list = b.expenses.slice().sort((x, y) => String(y.date).localeCompare(String(x.date))).filter(e => st.f === "all" || e.category === st.f);
    const productRow = c.cat.product > 0 && (st.f === "all") ? [h("div", { class: "fn-item", onclick: () => setAdminView("site-fin-products") }, h("span", { class: "fn-ic" }, ico("box")), h("span", { class: "fn-it" }, h("b", {}, "Buying products"), h("span", {}, c.items.length + " products · edit on Products")), h("b", { class: "fn-amt" }, money(c.cat.product)))] : [];
    root.replaceChildren(show(h("div", { "data-enter": "" }, batchBar(render),
      h("div", { class: "fn-head" }, h("p", { class: "aw-sub" }, "Everything you spend after buying the goods: ads, shipping, packaging, courier and the rest. Each one raises the real cost of a unit."), h("button", { class: "aw-btn primary", onclick: () => costForm(null, render) }, "+ Add a cost")),
      h("div", { style: "margin-bottom:14px;" }, chips),
      h("div", { class: "aw-card fn-list" }, productRow, list.length ? list.map(e => h("div", { class: "fn-item", onclick: () => costForm(e, render) }, h("span", { class: "fn-ic" }, ico((CATS[e.category] || CATS.other).icon)), h("span", { class: "fn-it" }, h("b", {}, e.note || (CATS[e.category] || CATS.other).label), h("span", {}, niceDate(e.date) + " · " + (CATS[e.category] || CATS.other).label + (e.productId && names.get(e.productId) ? " · for " + names.get(e.productId) : " · shared by all products"))), h("b", { class: "fn-amt" }, money(e.amount)))) : (productRow.length ? [] : [h("div", { class: "aw-empty", style: "padding:44px 20px;" }, "No costs here yet. Add your first one.")])))));
  });
  function costForm(e, render){
    const b = Fin.batch(), isNew = !e, src = e || { id: uid(), date: today(), category: "ads", amount: 0, productId: "", note: "" };
    const { body, foot } = openWide(isNew ? "Add a cost" : "Edit cost");
    let cat = src.category;
    const catSel = h("div", { class: "fn-cats" }); const paintCats = () => catSel.replaceChildren(...EXPENSE_CATS.map(k => h("button", { type: "button", class: "fn-cat" + (k === cat ? " on" : ""), onclick: () => { cat = k; paintCats(); } }, ico(CATS[k].icon, 18), CATS[k].label))); paintCats();
    const f = { amount: numInput(src.amount, "e.g. 5000"), date: h("input", { class: "adm-input", type: "date", value: src.date || today() }), note: textInput(src.note, "e.g. Facebook ads, week 1"),
      prod: h("select", { class: "adm-input" }, h("option", { value: "" }, "Shared by all products"), b.products.map(p => h("option", { value: p.id, selected: p.id === src.productId }, "Only " + p.name))) };
    body.replaceChildren(h("div", { class: "fn-form" }, h("span", { class: "fn-fl" }, "What kind of cost"), catSel, h("div", { class: "fn-two" }, fieldRow("Amount (৳)", f.amount), fieldRow("Date", f.date)), fieldRow("Note", f.note), fieldRow("Who is it for", f.prod, "Shared costs are split by product value (or units, or weight for shipping)")));
    foot.replaceChildren(
      !isNew ? h("button", { class: "adm-btn adm-btn-ghost", style: "color:var(--alt-bad);", onclick: async () => { b.expenses = b.expenses.filter(x => x.id !== src.id); await Fin.save(); closeDrawer(); render(); } }, "Delete") : h("span", { style: "flex:1;" }),
      h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Cancel"),
      h("button", { class: "adm-btn adm-btn-primary", onclick: async () => {
        const amount = toNum(f.amount.value); if (!(amount > 0)){ toast("Enter the amount."); return; }
        Object.assign(src, { category: cat, amount, date: f.date.value || today(), note: f.note.value.trim(), productId: f.prod.value });
        if (isNew) b.expenses.push(src);
        await Fin.save(); closeDrawer(); toast("Saved."); render();
      } }, "Save"));
  }

  /* ================================================================
     SALES
     ================================================================ */
  REGISTER("site-fin-sales", "Sales", async function render(){
    const root = $("#view-site-fin-sales"); if (!await ready(root, render)) return;
    if (allBatches && Fin.data.batches.length) return renderAllBatches(root, render);
    const b = Fin.batch(); if (!b) return needBatch(root, render);
    const c = compute(b, Fin.data), names = new Map(b.products.map(p => [p.id, p.name]));
    const list = salesOf(b).slice().sort((x, y) => String(y.date).localeCompare(String(x.date)));
    const linked = b.products.filter(p => p.webId).length;
    const label = { delivered: "Delivered", pending: "With courier", returned: "Returned" };
    root.replaceChildren(show(h("div", { "data-enter": "" }, batchBar(render),
      h("div", { class: "fn-stats three" }, stat("Delivered", c.deliveredOrders + " orders", money(c.revenue) + " received"), stat("With courier", c.pendingOrders + " orders", money(c.pendingNet) + " coming"), stat("Returned", c.returnedOrders + " orders", money(c.cat.returns) + " return cost", c.returnedOrders ? "warnstat" : "")),
      h("div", { class: "fn-head" }, h("p", { class: "aw-sub" }, "Orders from your website count here by themselves for every product you linked (Products & prices → Edit → Website product). Use the button only for sales outside the website, like Facebook or in person."), h("button", { class: "aw-btn primary", onclick: () => saleForm(null, render) }, "+ Add other sale")),
      !linked && b.products.length ? h("div", { class: "fn-tip info", style: "margin-bottom:14px;" }, h("i", {}), h("span", {}, "None of your products is linked to a website product yet, so website orders are not counted. Open Products & prices, edit a product and pick its website product.")) : null,
      h("div", { class: "aw-card fn-list" }, list.length ? list.map(s => h("div", { class: "fn-item", onclick: () => (s.auto ? setAdminView("site-orders") : saleForm(s, render)) }, h("span", { class: "fn-ic" }, ico(s.status === "returned" ? "undo" : s.status === "pending" ? "truck" : "check")), h("span", { class: "fn-it" }, h("b", {}, (names.get(s.productId) || "Deleted product") + " × " + toNum(s.qty)), h("span", {}, niceDate(s.date) + " · " + label[s.status || "delivered"] + (s.auto ? " · website order" : " · added by you") + (toNum(s.discount) ? " · discount " + money(s.discount) : ""))), h("b", { class: "fn-amt" + (s.status === "returned" ? " neg" : "") }, s.status === "returned" ? "−" + money(s.returnCost) : money(Math.max(0, toNum(s.qty) * toNum(s.price) - toNum(s.discount)))))) : [h("div", { class: "aw-empty", style: "padding:44px 20px;" }, b.products.length ? "No sales yet. Website orders of linked products appear here by themselves." : "Add a product first, then link it to a website product.")]))));
  });
  function saleForm(s, render){
    const b = Fin.batch(); if (!b.products.length){ toast("Add a product first."); return; }
    const c = compute(b, Fin.data), isNew = !s, src = s || { id: uid(), date: today(), productId: b.products[0].id, qty: 1, price: 0, discount: 0, status: "delivered", returnCost: 0 };
    const { body, foot } = openWide(isNew ? "Add a sale" : "Edit sale");
    let status = src.status || "delivered";
    const prod = h("select", { class: "adm-input" }, b.products.map(p => h("option", { value: p.id, selected: p.id === src.productId }, p.name)));
    const f = { qty: numInput(src.qty, "1", { inputmode: "numeric" }), price: numInput(src.price, "price each"), disc: numInput(src.discount, "optional"), date: h("input", { class: "adm-input", type: "date", value: src.date || today() }), ret: numInput(src.returnCost, "fee you paid") };
    const retRow = fieldRow("Return cost (৳)", f.ret, "Courier / return fee you had to pay");
    const hint = h("div", { class: "fn-preview" });
    const sync = () => { retRow.style.display = status === "returned" ? "" : "none"; const x = c.items.find(i => i.p.id === prod.value); if (x && !toNum(f.price.value) && isNew) f.price.placeholder = "e.g. " + (x.planned || x.goalPrice); hint.replaceChildren(x ? h("span", {}, "Goal price: ", h("b", {}, money(x.goalPrice)), " · your price: ", h("b", {}, x.myPrice > 0 ? money(x.myPrice) : "not set"), " · cost of 1: ", h("b", {}, money(x.unit))) : ""); };
    prod.addEventListener("change", () => { const x = c.items.find(i => i.p.id === prod.value); if (x && isNew) f.price.value = String(x.planned || x.goalPrice || ""); sync(); });
    if (isNew){ const x = c.items.find(i => i.p.id === prod.value); if (x) f.price.value = String(x.planned || x.goalPrice || ""); }
    body.replaceChildren(h("div", { class: "fn-form" }, fieldRow("Product", prod), hint,
      h("div", { class: "fn-two" }, fieldRow("Quantity", f.qty), fieldRow("Sold at (৳ each)", f.price)),
      h("div", { class: "fn-two" }, fieldRow("Discount on the order (৳)", f.disc), fieldRow("Date", f.date)),
      h("span", { class: "fn-fl" }, "Status"), seg([["delivered", "Delivered"], ["pending", "With courier"], ["returned", "Returned"]], status, k => { status = k; sync(); }), retRow));
    sync();
    foot.replaceChildren(
      !isNew ? h("button", { class: "adm-btn adm-btn-ghost", style: "color:var(--alt-bad);", onclick: async () => { b.sales = b.sales.filter(x => x.id !== src.id); await Fin.save(); closeDrawer(); render(); } }, "Delete") : h("span", { style: "flex:1;" }),
      h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Cancel"),
      h("button", { class: "adm-btn adm-btn-primary", onclick: async () => {
        const qty = Math.floor(toNum(f.qty.value)); if (!(qty > 0)){ toast("Enter the quantity."); return; }
        Object.assign(src, { productId: prod.value, qty, price: toNum(f.price.value), discount: toNum(f.disc.value), date: f.date.value || today(), status, returnCost: status === "returned" ? toNum(f.ret.value) : 0 });
        if (isNew) b.sales.push(src);
        await Fin.save(); closeDrawer(); toast("Saved."); render();
      } }, "Save"));
  }

  /* ================================================================
     BUDGET & GOAL
     ================================================================ */
  REGISTER("site-fin-budget", "Budget & goal", async function render(){
    const root = $("#view-site-fin-budget"); if (!await ready(root, render)) return;
    if (allBatches && Fin.data.batches.length) return renderAllBatches(root, render);
    const b = Fin.batch(); if (!b) return needBatch(root, render);
    const c = compute(b, Fin.data), totalPct = sum(BUDGET_KEYS.map(k => toNum(b.budget[k])));
    const rows = BUDGET_KEYS.map(k => {
      const pctIn = numInput(b.budget[k], "%", { style: "width:78px;", plain: true }), limIn = numInput((b.limits || {})[k], "auto", { style: "width:130px;" });
      const calc = h("b", { class: "fn-calc" }, money(limitOf(b, k)));
      const upd = () => { b.budget[k] = clamp(toNum(pctIn.value), 0, 100); if (toNum(limIn.value) > 0) b.limits[k] = toNum(limIn.value); else delete b.limits[k]; calc.textContent = money(limitOf(b, k)); };
      pctIn.addEventListener("input", upd); limIn.addEventListener("input", upd);
      pctIn.addEventListener("change", async () => { upd(); await Fin.save(); render(); }); limIn.addEventListener("change", async () => { upd(); await Fin.save(); render(); });
      return h("div", { class: "fn-brow" }, h("div", { class: "fn-bn" }, h("b", {}, BUDGET_LABEL[k]), h("span", { class: "aw-sub" }, BUDGET_HINT[k])), h("div", { class: "fn-bi" }, h("label", {}, pctIn, "%"), h("label", {}, "or ৳", limIn)), calc);
    });
    root.replaceChildren(show(h("div", { "data-enter": "" }, batchBar(render),
      h("div", { class: "fn-grid" },
        h("div", { class: "fn-col" }, card("Goal for this batch", "The numbers the whole plan is built on",
          h("div", { class: "fn-row" }, h("span", {}, "Money you put in"), h("b", {}, money(b.capital))), h("div", { class: "fn-row" }, h("span", {}, "Money you want to end with"), h("b", {}, money(c.baseTarget))), h("div", { class: "fn-row" }, h("span", {}, "Profit you aim for"), h("b", {}, money(c.targetProfit))), h("div", { class: "fn-row" }, h("span", {}, "Days to sell"), h("b", {}, b.days ? b.days + " days" : "not set")), h("div", { class: "fn-row" }, h("span", {}, "Returns buffer · COD fee"), h("b", {}, b.returnRate + "% · " + b.codRate + "%")),
          h("button", { class: "aw-btn primary", style: "margin-top:14px;", onclick: () => batchForm(b, render) }, "Edit goal & settings"))),
        h("div", { class: "fn-col" }, card("Spending limits", "Split your capital by percent, or set an exact ৳ limit for any line",
          h("div", { class: "fn-budgetform" }, rows),
          h("div", { class: "fn-gap " + (Math.round(totalPct) === 100 ? "good" : "bad") }, "Percentages add up to " + Math.round(totalPct) + "%" + (Math.round(totalPct) === 100 ? "" : " — they should add up to 100%")),
          h("label", { class: "fn-f", style: "margin-top:14px;" }, h("span", { class: "fn-fl" }, "Warn me when a limit is used up to (%)"), (() => { const w = numInput(b.warnAt, "80", { style: "width:90px;", plain: true }); w.addEventListener("change", async () => { b.warnAt = clamp(toNum(w.value) || 80, 10, 100); await Fin.save(); toast("Saved."); }); return w; })())))))));
  });

  /* ================================================================
     BEFORE LAUNCH (setup costs)
     ================================================================ */
  REGISTER("site-fin-setup", "Before launch", async function render(){
    const root = $("#view-site-fin-setup"); if (!await ready(root, render)) return;
    const d = Fin.data, total = setupTotal(d);
    const list = d.setup.slice().sort((x, y) => String(y.date).localeCompare(String(x.date)));
    const recurring = sum(d.setup.filter(s => s.monthly).map(s => toNum(s.amount)));
    root.replaceChildren(show(h("div", { "data-enter": "" },
      h("div", { class: "fn-stats three" }, stat("Spent before launch", money(total), d.setup.length + " items", "dark"), stat("Every month", money(recurring), "subscriptions that repeat"), stat("Earned back", money(Math.min(total, Math.max(0, sum(d.batches.map(x => compute(x, d).profit))))), "from profit of all batches")),
      h("div", { class: "fn-head" }, h("p", { class: "aw-sub" }, "What you spent to get the business ready: website, hosting, database plan, domain, logo, photos. Monthly items keep adding up each month automatically."), h("button", { class: "aw-btn primary", onclick: () => setupForm(null, render) }, "+ Add a cost")),
      h("div", { class: "aw-card fn-list" }, list.length ? list.map(s => h("div", { class: "fn-item", onclick: () => setupForm(s, render) }, h("span", { class: "fn-ic" }, ico(s.monthly ? "repeat" : "tool")), h("span", { class: "fn-it" }, h("b", {}, s.name), h("span", {}, niceDate(s.date) + (s.monthly ? " · " + money(s.amount) + " every month" : " · one time"))), h("b", { class: "fn-amt" }, money(s.monthly ? toNum(s.amount) * Math.max(1, Math.floor(daysBetween(s.date || today(), today()) / 30) + 1) : s.amount)))) : [h("div", { class: "aw-empty", style: "padding:44px 20px;" }, "Nothing here yet. Start with your website deploy and database subscription.")]),
      d.setup.length ? h("p", { class: "aw-sub", style: "margin-top:12px;" }, "Tip: in Budget & goal, tick \"Recover my before-launch costs\" so the goal prices cover these too.") : null)));
  });
  function setupForm(s, render){
    const d = Fin.data, isNew = !s, src = s || { id: uid(), name: "", amount: 0, date: today(), monthly: false };
    const { body, foot } = openWide(isNew ? "Add a before-launch cost" : "Edit cost");
    const ideas = ["Website deploy", "Domain name", "Hosting / server", "Database subscription", "Logo & branding", "Product photos", "Business registration"];
    const f = { name: textInput(src.name, "e.g. Website deploy"), amount: numInput(src.amount, "e.g. 6000"), date: h("input", { class: "adm-input", type: "date", value: src.date || today() }) };
    let monthly = !!src.monthly;
    const howBox = h("div", {});
    const paintHow = () => howBox.replaceChildren(seg([["once", "One time"], ["monthly", "Every month"]], monthly ? "monthly" : "once", k => { monthly = k === "monthly"; }));
    paintHow();
    body.replaceChildren(h("div", { class: "fn-form" }, fieldRow("What was it for", f.name),
      h("div", { class: "fn-ideas" }, ideas.map(i => h("button", { type: "button", class: "aw-chip", onclick: () => { f.name.value = i; if (/subscription|hosting|server/i.test(i)){ monthly = true; paintHow(); } } }, i))),
      h("div", { class: "fn-two" }, fieldRow("Amount (৳)", f.amount), fieldRow("Date paid", f.date)),
      h("span", { class: "fn-fl" }, "How often"), howBox));
    foot.replaceChildren(
      !isNew ? h("button", { class: "adm-btn adm-btn-ghost", style: "color:var(--alt-bad);", onclick: async () => { d.setup = d.setup.filter(x => x.id !== src.id); await Fin.save(); closeDrawer(); render(); } }, "Delete") : h("span", { style: "flex:1;" }),
      h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Cancel"),
      h("button", { class: "adm-btn adm-btn-primary", onclick: async () => {
        const name = f.name.value.trim(), amount = toNum(f.amount.value); if (!name || !(amount > 0)){ toast("Add a name and an amount."); return; }
        Object.assign(src, { name, amount, date: f.date.value || today(), monthly });
        if (isNew) d.setup.push(src);
        await Fin.save(); closeDrawer(); toast("Saved."); render();
      } }, "Save"));
  }

/* ================================================================
     PRICING — set the website prices of a batch from its goal prices, or run a sale, all optional and undoable.
     A sale is a real percent off the regular price. (Customers can still use discount codes on top.)
     ================================================================ */
  function pricingForm(b, render){
    const { body, foot } = openWide("Pricing — " + b.name);
    const c = compute(b, Fin.data), linked = c.items.filter(x => x.p.webId);
    const web = id => (Fin.webProducts || []).find(w => String(w.id) === String(id));
    const close = h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Close");
    if (!SERVER || !linked.length){
      body.replaceChildren(h("p", { class: "aw-sub" }, !SERVER ? "Changing website prices needs the live server." : "None of this batch's products is linked to a website product yet. Open Products & prices, edit a product and pick its website product, then come back."));
      foot.replaceChildren(close); return;
    }
    let mode = "price";
    const pct = numInput(0, "e.g. 5", { plain: true }), table = h("div", { class: "fn-ptable" }), note = h("p", { class: "aw-sub" }), actions = h("span", { class: "fn-pact" });
    const margin = x => ceil10(x.planned * (1 + clamp(toNum(pct.value), 0, 200) / 100));
    const saleOf = w => Math.max(1, Math.round(w.price * (1 - clamp(toNum(pct.value), 0, 90) / 100)));
    async function apply(payloadFor, done){
      const rows = linked.map(x => ({ x, w: web(x.p.webId) })).filter(r => r.w);
      if (!rows.length || !confirm("This changes " + rows.length + " product" + (rows.length === 1 ? "" : "s") + " on your live website right now. Continue?")) return;
      let ok = 0;
      for (const { x, w } of rows){ const payload = payloadFor(x, w); if (!payload) continue; const r = await api("PATCH", "/api/admin/products/" + encodeURIComponent(w.id), payload); if (r.ok) ok++; else toast((x.p.name) + ": " + ((r.data && r.data.error) || "not changed")); }
      AdminKit.clearProductCache(); await Fin.loadWebProducts(); toast(done + " (" + ok + " product" + (ok === 1 ? "" : "s") + ")."); render(); paint();
    }
    function paint(){
      const v = clamp(toNum(pct.value), 0, mode === "price" ? 200 : 90);
      table.replaceChildren(h("div", { class: "fn-prow head" }, h("span", {}, "Product"), h("span", {}, mode === "price" ? "Goal price" : "Regular price"), h("span", {}, "On website now"), h("span", {}, mode === "price" ? "New price" : "Sale price")),
        ...linked.map(x => { const w = web(x.p.webId); if (!w) return h("div", { class: "fn-prow" }, h("span", {}, x.p.name), h("span", {}, "—"), h("span", {}, "not on website"), h("span", {}, "—")); return h("div", { class: "fn-prow" }, h("span", {}, x.p.name), h("span", {}, money(mode === "price" ? x.planned : w.price)), h("span", {}, w.salePrice ? money(w.salePrice) + " (sale)" : money(w.price)), h("b", {}, mode === "price" ? money(margin(x)) : (v > 0 ? money(saleOf(w)) : "no sale"))); }));
      note.textContent = mode === "price" ? "The new price is your goal price plus the margin you type. 0% uses the goal price exactly. Leave the percent empty and press nothing if you do not want to change prices." : "A sale shows the regular price crossed out with the sale price and a SALE tag on the website. End it any time to go back to the regular price.";
      actions.replaceChildren(...[].concat(mode === "price"
        ? h("button", { class: "adm-btn adm-btn-primary", onclick: () => apply((x, w) => { const np = margin(x); return { price: np, salePrice: w.salePrice && w.salePrice >= np ? null : undefined }; }, "Prices updated") }, "Apply prices to website")
        : [h("button", { class: "adm-btn adm-btn-ghost", onclick: () => apply((x, w) => (w.salePrice ? { salePrice: null } : null), "Sale ended") }, "End sale"), h("button", { class: "adm-btn adm-btn-primary", onclick: () => { if (!(toNum(pct.value) > 0)){ toast("Type the discount percent first."); return; } apply((x, w) => ({ salePrice: saleOf(w) }), "Sale started"); } }, "Start sale")]));   // spread: replaceChildren does not flatten arrays
    }
    pct.addEventListener("input", paint);
    body.replaceChildren(h("div", { class: "fn-form" }, h("span", { class: "fn-fl" }, "What do you want to do"),
      seg([["price", "Set prices"], ["sale", "Run a sale"]], mode, k => { mode = k; pct.value = ""; paint(); }),
      fieldRow("Percent", pct, ""), table, note));
    foot.replaceChildren(close, actions); paint();
  }

  /* ================================================================
     STORE — every batch's products in one place (the bag)
     Real batches count; estimates and hidden things only show when asked for. Hiding never changes the accounts.
     ================================================================ */
  REGISTER("site-fin-store", "Store", async function render(){
    const root = $("#view-site-fin-store"); if (!await ready(root, render)) return;
    const d = Fin.data; if (!d.batches.length) return needBatch(root, render);
    const st = render.state || (render.state = { batch: "all", est: false, hidden: false });
    const all = d.batches.map(b => ({ b, c: compute(b, d) }));
    const counted = all.filter(x => x.b.status !== "planning" && !x.b.hidden);
    const stockUnits = sum(counted.map(x => sum(x.c.items.filter(i => !i.p.hidden).map(i => i.remaining))));
    const stockCost = sum(counted.map(x => sum(x.c.items.filter(i => !i.p.hidden).map(i => i.remaining * i.unit))));
    const expected = sum(counted.map(x => sum(x.c.items.filter(i => !i.p.hidden).map(i => i.remaining * i.planned * x.c.factor))));
    const productCount = sum(counted.map(x => x.c.items.filter(i => !i.p.hidden).length));
    const shown = all.filter(x => (st.batch === "all" || x.b.id === st.batch) && (st.batch !== "all" || ((st.est || x.b.status !== "planning") && (st.hidden || !x.b.hidden))));
    const toggle = (label, key) => { const box = h("input", { type: "checkbox", checked: st[key], style: "width:16px;height:16px;" }); box.addEventListener("change", () => { st[key] = box.checked; render(); }); return h("label", { class: "fn-check small" }, box, h("span", {}, label)); };
    const chips = h("div", { class: "chips" }, [["all", "All batches"]].concat(all.map(x => [x.b.id, x.b.name + (x.b.status === "planning" ? " · estimate" : "") + (x.b.hidden ? " · hidden" : "")])).map(([k, l]) => h("button", { class: "aw-chip" + (st.batch === k ? " on" : ""), onclick: () => { st.batch = k; render(); } }, l)));
    const groups = shown.map(({ b, c }) => {
      const items = c.items.filter(i => st.hidden || !i.p.hidden || st.batch === b.id);
      const left = c.items.filter(i => i.remaining > 0), remUnits = sum(left.map(i => i.remaining));
      const avgGoal = remUnits > 0 ? sum(left.map(i => i.remaining * i.goalPrice)) / remUnits : 0;
      const progress = c.target > 0 ? clamp((c.cash + c.pendingNet) / c.target, 0, 1) : 0;
      const head = h("div", { class: "fn-bgh" },
        h("div", { class: "fn-bgt2" }, h("b", {}, b.name), b.status === "planning" ? h("span", { class: "fn-tag est" }, "Estimate") : h("span", { class: "fn-tag real" }, "Real"), b.hidden ? h("span", { class: "fn-tag" }, "Hidden") : null),
        h("div", { class: "fn-bgs" }, c.target > 0 ? "Goal " + money(c.target) + " · " + (c.need > 0 ? money(c.need) + " still to earn" : "reached") : "No goal set",
          remUnits > 0 && c.need > 0 ? " · sell the " + remUnits + " units left for about " + money(avgGoal) + " each" : ""),
        h("div", { class: "fn-prog" }, h("i", { style: "width:" + progress * 100 + "%;" })),
        h("div", { class: "fn-bga" },
          h("button", { class: "aw-btn small", onclick: async () => { allBatches = false; d.activeId = b.id; await Fin.save(); setAdminView("site-fin-products"); } }, "Open batch"),
          h("button", { class: "aw-btn small", onclick: () => pricingForm(b, render) }, "Pricing…"),
          h("button", { class: "aw-btn small", onclick: async () => { b.hidden = !b.hidden; await Fin.save(); render(); } }, b.hidden ? "Show in store" : "Hide batch")));
      const rows = items.length ? items.map(x => h("div", { class: "fn-srow" + (x.p.hidden ? " dim" : "") },
        h("div", { class: "fn-sn" }, h("b", {}, x.p.name), h("span", {}, x.remaining + " of " + x.units + " left · " + x.delivered + " sold" + (x.pending ? " · " + x.pending + " with courier" : ""))),
        h("div", { class: "fn-sv" }, h("span", { class: "fn-l" }, "Cost of 1"), h("b", {}, money(x.unit))),
        h("div", { class: "fn-sv goal" }, h("span", { class: "fn-l" }, "Sell at"), h("b", {}, money(x.goalPrice))),
        h("div", { class: "fn-sv" }, h("span", { class: "fn-l" }, "Your price"), h("b", {}, x.myPrice > 0 ? money(x.myPrice) : "—")),
        h("div", { class: "fn-sv" }, h("span", { class: "fn-l" }, "Profit on 1"), h("b", { class: x.unitProfit < 0 ? "neg" : "" }, money(x.unitProfit))),
        h("button", { class: "aw-btn small", onclick: async () => { x.p.hidden = !x.p.hidden; await Fin.save(); render(); } }, x.p.hidden ? "Show" : "Hide"))) : [h("div", { class: "aw-empty", style: "padding:26px 20px;" }, b.products.length ? "All products of this batch are hidden." : "No products in this batch yet.")];
      return h("section", { class: "aw-card fn-bgroup" + (b.hidden || b.status === "planning" ? " soft" : "") }, head, h("div", { class: "fn-srows" }, rows));
    });
    root.replaceChildren(show(h("div", { "data-enter": "" },
      h("div", { class: "fn-head" }, h("p", { class: "aw-sub" }, "Every product from every batch in one place, with the batch it belongs to. Hide what you don't want to see, or keep a batch as an estimate while you are only planning."), h("button", { class: "aw-btn small", onclick: () => batchForm(null, render) }, "+ New batch")),
      h("div", { class: "fn-stats" },
        stat("Products in store", String(productCount), counted.length + " real batches", "dark"),
        stat("Units in stock", String(stockUnits), "not yet sold or shipped"),
        stat("Stock at cost", money(stockCost), "what it cost you"),
        stat("Expected from stock", money(expected), "at your prices, after returns")),
      h("div", { style: "margin-bottom:12px;" }, chips),
      h("div", { class: "fn-toggles" }, toggle("Show estimates", "est"), toggle("Show hidden", "hidden")),
      groups.length ? h("div", { class: "fn-groups" }, groups) : emptyState("Nothing to show", "Turn on \"Show estimates\" or \"Show hidden\", or create a batch.", null))));
  });

  window.AdminFinance = { compute, pace, insights, Fin };
})();
