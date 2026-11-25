/* ================================================================
   ADMIN — new chrome: top pill navigation, page header, avatar menu, and the "Today" dashboard.
   Six big sections (Today, Website, Products, Orders, Customers, Settings); each one that has more than one screen
   shows a small tab row under the title. Loaded last: it arranges every screen, old and new.
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined") return;
  const { h, svg, money, trunc, toast, SERVER, api } = AdminKit;
  const content = document.getElementById("admin-content");
  const $ = id => document.getElementById(id);
  const REGISTER = (key, title, render) => { VIEW_TITLES[key] = title; VIEW_RENDERERS[key] = render; content.appendChild(h("div", { class: "admin-view", "data-view": key, id: "view-" + key })); };
  const show = el => { el.classList.add("in"); el.querySelectorAll("[data-enter]").forEach(e => e.classList.add("in")); return el; };
  const local = (fn, dflt) => { try { return typeof window[fn] === "function" ? window[fn]() : dflt; } catch (e) { return dflt; } };

  /* ---------------- numbers that need attention (shared by Today and the badges) ---------------- */
  let counts = { orders: 0, msgs: 0, reviews: 0, low: 0, reqs: 0, risk: 0, lowNames: [] }, countsAt = 0, pending = null;
  async function getCounts(force){
    if (!force && Date.now() - countsAt < 10000) return counts;
    if (pending) return pending;
    pending = (async () => {
      const n = { orders: 0, msgs: 0, reviews: 0, low: 0, reqs: 0, risk: 0, lowNames: [] };
      try {
        if (SERVER){
          const safe = p => p.catch(() => null);
          const [o, t, r, s, q] = await Promise.all([safe(api("GET", "/api/admin/orders")), safe(api("GET", "/api/admin/tickets")), safe(api("GET", "/api/admin/reviews?status=pending")), safe(api("GET", "/api/admin/stats")), safe(api("GET", "/api/admin/custom-requests"))]);
          n.orders = o && o.ok ? (o.data.orders || []).filter(x => x.status === "pending").length : 0;
          n.msgs = t && t.ok ? (t.data.tickets || []).filter(x => x.status !== "closed").length : 0;
          n.reviews = r && r.ok ? (r.data.reviews || []).length : 0;
          n.lowNames = s && s.ok ? (s.data.lowStock || []).map(p => p.name) : []; n.low = n.lowNames.length;
          n.reqs = q && q.ok ? (q.data.requests || []).filter(x => ["submitted", "under-review"].includes(x.status)).length : 0;
        } else {
          n.orders = local("allOrders", []).filter(o => o.status === "pending").length;
          n.msgs = local("allTickets", []).filter(t => t.status === "Open").length;
          n.reviews = local("allReviews", []).filter(r => r.status === "pending").length;
          n.lowNames = local("effectiveProducts", []).filter(p => p.stock <= 5).map(p => p.name); n.low = n.lowNames.length;
          n.reqs = local("allCustomRequests", []).filter(r => !r.archived && ["submitted", "under-review"].includes(r.status)).length;
        }
      } catch (e) { /* keep zeros */ }
      try { if (window.AdminOps){ const sn = await AdminOps.snapshot(force); n.orders = sn.orders.filter(o => o.status === "pending").length; n.risk = AdminOps.attention(sn).length; } } catch (e) { /* keep the simple counts */ }
      counts = n; countsAt = Date.now(); pending = null; paintBadges();
      return n;
    })();
    return pending;
  }

  /* ================================================================
     TODAY
     ================================================================ */
  const STATUS = { pending: ["New", "new"], confirmed: ["Confirmed", "ok"], packed: ["Packed", "go"], shipped: ["Shipped", "go"], "out-for-delivery": ["On the way", "go"], delivered: ["Delivered", "ok"], cancelled: ["Cancelled", "bad"], returned: ["Returned", "bad"] };
  const ago = ms => { const m = Math.max(0, Math.floor((Date.now() - ms) / 60000)); return m < 1 ? "just now" : m < 60 ? m + "m ago" : m < 1440 ? Math.floor(m / 60) + "h ago" : Math.floor(m / 1440) + "d ago"; };
  const arrow = () => svg('<path d="M9 6l6 6-6 6"/>', 16);
  const hrNow = new Date().getHours();
  const GREETING = hrNow < 12 ? "Good morning" : hrNow < 18 ? "Good afternoon" : "Good evening";

  /* smooth line + soft area, drawn from points; values 0..max */
  function curve(pts){
    return pts.map((p, i) => i === 0 ? "M" + p[0] + "," + p[1] : "C" + ((pts[i - 1][0] + p[0]) / 2) + "," + pts[i - 1][1] + " " + ((pts[i - 1][0] + p[0]) / 2) + "," + p[1] + " " + p[0] + "," + p[1]).join(" ");
  }
  function sparkline(vals){
    const W = 200, H = 52, max = Math.max(1, ...vals), n = vals.length;
    const pts = vals.map((v, i) => [Math.round(W * i / Math.max(1, n - 1)), Math.round(H - 8 - (H - 18) * v / max)]);
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 " + W + " " + H); s.setAttribute("preserveAspectRatio", "none"); s.setAttribute("class", "spark");
    s.innerHTML = '<defs><linearGradient id="spg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".45"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="' + curve(pts) + ' L' + W + "," + H + " L0," + H + ' Z" fill="url(#spg)"/><path d="' + curve(pts) + '" fill="none" stroke="#ffffff" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linecap="round"/>';
    return s;
  }
  function areaChart(days, key, fmt){
    const W = 640, H = 200, max = Math.max(1, ...days.map(d => d[key])) * 1.12, n = days.length;
    const X = i => Math.round(W * i / Math.max(1, n - 1)), Y = v => Math.round(8 + (H - 16) * (1 - v / max));
    const pts = days.map((d, i) => [X(i), Y(d[key])]);
    const box = h("div", { class: "chart" });
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 " + W + " " + H); s.setAttribute("preserveAspectRatio", "none");
    s.innerHTML = '<defs><linearGradient id="arg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#11110F" stop-opacity=".16"/><stop offset="1" stop-color="#11110F" stop-opacity="0"/></linearGradient></defs>' +
      '<g class="grid">' + [0.25, 0.5, 0.75, 1].map(f => '<line x1="0" x2="' + W + '" y1="' + Math.round(8 + (H - 16) * (1 - f)) + '" y2="' + Math.round(8 + (H - 16) * (1 - f)) + '"/>').join("") + '</g>' +
      '<path class="ar" d="' + curve(pts) + " L" + W + "," + H + " L0," + H + ' Z" fill="url(#arg)"/><path class="ln" d="' + curve(pts) + '"/>';
    const cur = h("div", { class: "cur" }), dot = h("div", { class: "dot" }), tip = h("div", { class: "tip" });
    const hv = h("div", { class: "hv" });
    const xs = h("div", { class: "xs" }, [0, Math.floor((n - 1) / 3), Math.floor(2 * (n - 1) / 3), n - 1].map(i => h("span", {}, days[i] ? days[i].label : "")));
    hv.addEventListener("mousemove", e => {
      const r = hv.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left) / r.width * (n - 1))));
      const left = (X(i) / W * 100), top = (Y(days[i][key]) / H * 100);
      cur.style.left = left + "%"; dot.style.left = left + "%"; dot.style.top = top + "%"; tip.style.left = Math.min(88, Math.max(12, left)) + "%";
      tip.replaceChildren(h("b", {}, fmt(days[i][key])), h("span", {}, days[i].label)); box.classList.add("on");
    });
    hv.addEventListener("mouseleave", () => box.classList.remove("on"));
    box.append(s, hv, cur, dot, tip, xs);
    return box;
  }

  REGISTER("site-today", GREETING, async function render(){
    const root = $("view-site-today");
    const go = key => () => setAdminView(key);
    const view = (live, localKey) => VIEW_RENDERERS[SERVER ? live : localKey] ? (SERVER ? live : localKey) : null;
    const ordersView = "site-orders", msgView = "site-messages", revView = "site-reviews";
    const ic = p => h("span", { class: "chip" }, svg('<path d="' + p + '"/>', 16));
    const statCard = (opts) => h("button", { class: "td-stat" + (opts.dark ? " dark" : "") + (opts.hot ? " hot" : ""), onclick: opts.on },
      h("span", { class: "top" }, h("span", { class: "lbl" }, opts.label), ic(opts.icon)),
      h("span", { class: "big" + (opts.m ? " m" : "") }, opts.value), h("span", { class: "hint" }, opts.hint), opts.spark || null);
    const stats = h("div", { class: "td-stats" }, [0, 1, 2, 3].map(() => h("div", { class: "sk", style: "height:176px;" })));
    const chartCard = h("div", { class: "td-card" }, h("div", { class: "sk", style: "height:250px;border:0;" }));
    const recent = h("div", { class: "td-card" }, h("div", { class: "sk", style: "height:250px;border:0;" }));
    const quick = (title, sub, path, on) => h("button", { class: "td-q", onclick: on }, h("span", { class: "ic" }, svg('<path d="' + path + '"/>', 18)), h("span", { class: "tx" }, h("b", {}, title), h("span", {}, sub)), arrow());
    const alertHost = h("div", {});
    const dark = h("div", { class: "td-card dark" },
      h("div", { class: "td-sec" }, h("div", {}, h("div", { class: "td-h" }, "Quick start"), h("div", { class: "td-s" }, "The things owners do most"))),
      h("div", { class: "td-qs" },
        quick("Edit my website", "Click anything on the page to change it", "M12 20h9M16.5 3.5a2 2 0 0 1 3 3L7 19l-4 1 1-4z", go("site-visual")),
        quick("Rearrange collections", "Drag cards into place", "M4 6h16M4 12h16M4 18h10", () => { VIEW_RENDERERS["site-visual"].page = "collections.html"; go("site-visual")(); }),
        quick("Add a product", "Photos, price and stock", "M12 5v14M5 12h14", () => { VIEW_RENDERERS["site-products"].openNew = true; setAdminView("site-products"); })),
      h("a", { class: "td-open", href: "Home.html", target: "_blank", rel: "noopener" }, "Open my website ", svg('<path d="M7 17L17 7M8 7h9v9"/>', 14)));
    const side = h("div", { class: "td-card", style: "display:flex;flex-direction:column;" }, h("div", { class: "sk", style: "height:250px;border:0;" }));
    const lower = h("div", { class: "td-row" }, recent, side);

    root.replaceChildren(show(h("div", { "data-enter": "" },
      SERVER ? null : h("div", { class: "td-note" }, h("b", {}, "Working on your own computer. "), "What you change here shows on this computer's copy of the website, so you can try everything out. Once the site is live with its server, these same screens change the real site."),
      alertHost, stats, h("div", { class: "td-row" }, chartCard, dark), lower)));

    const n = await getCounts(true);
    const answer = n.msgs + n.reviews + n.reqs, total = n.orders + answer;
    if (n.risk) alertHost.replaceChildren(h("button", { class: "fr-banner", onclick: go("site-fraud") }, svg('<path d="M12 3l9 16H3z"/><path d="M12 10v4M12 17h.01"/>', 18), h("span", {}, h("b", {}, n.risk + (n.risk === 1 ? " order looks suspicious" : " orders look suspicious")), " — check them before you pack"), h("span", { class: "go" }, "Open Fraud Shield →")));
    const sub = $("adm-sub");
    if (sub) sub.textContent = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" }) + " · " + (total ? total + (total === 1 ? " thing needs" : " things need") + " you" : "nothing needs you right now");

    // data for charts and the list
    let days = [], orders = [];
    try {
      if (SERVER){
        const o = await api("GET", "/api/admin/orders").catch(() => null);
        orders = o && o.ok ? (o.data.orders || []).map(x => ({ id: "ALT-" + String(x.id).slice(0, 8).toUpperCase(), name: x.customer && x.customer.name, total: x.total, status: x.status, at: x.createdAt })) : [];
      } else {
        const real = typeof hasAnyRealOrders === "function" && hasAnyRealOrders();
        orders = local("allOrders", []).filter(o => !real || !o.demo).map(o => ({ id: o.id, name: typeof customerNameForOrder === "function" ? customerNameForOrder(o) : "Customer", total: typeof orderAmount === "function" ? orderAmount(o) : 0, status: o.status, at: o.placedAt }));
      }
      orders.sort((a, b) => b.at - a.at);
      for (let i = 13; i >= 0; i--){
        const d = new Date(Date.now() - i * 86400000), day = orders.filter(o => o.status !== "cancelled" && new Date(o.at).toDateString() === d.toDateString());
        days.push({ label: (d.getMonth() + 1) + "/" + String(d.getDate()).padStart(2, "0"), orders: day.length, revenue: day.reduce((s, o) => s + (Number(o.total) || 0), 0) });
      }
    } catch (e) { /* empty states below */ }
    const sumO = days.reduce((s, d) => s + d.orders, 0), sumR = days.reduce((s, d) => s + d.revenue, 0);

    stats.replaceChildren(
      statCard({ dark: true, label: "New orders", value: String(n.orders), hint: n.orders ? "waiting for you to confirm" : "all caught up", icon: "M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8", on: go(ordersView || "site-products"), spark: sumO ? sparkline(days.map(d => d.orders)) : null }),
      statCard({ label: "Sales, 14 days", value: money(sumR), m: true, hint: sumO + (sumO === 1 ? " order" : " orders") + " in the last 14 days", icon: "M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.8 4.5 3.2 4.5 1.5 4.5 3.3-2 3-4.5 3-4.5-1.3-4.5-3", on: go(ordersView || "site-products") }),
      statCard({ hot: answer > 0, label: "To answer", value: String(answer), hint: answer ? [n.msgs && n.msgs + (n.msgs === 1 ? " message" : " messages"), n.reviews && n.reviews + (n.reviews === 1 ? " review" : " reviews"), n.reqs && n.reqs + (n.reqs === 1 ? " request" : " requests")].filter(Boolean).join(" · ") : "no messages or reviews waiting", icon: "M4 5h16v11H8l-4 4z", on: go((n.msgs || !n.reviews) ? (msgView || "site-products") : (revView || "site-products")) }),
      statCard({ hot: n.low > 0, label: "Running low", value: String(n.low), hint: n.low ? trunc(n.lowNames.join(", "), 44) : "stock looks healthy", icon: "M6 8h12l-1 12H7zM9 8a3 3 0 016 0", on: go("site-products") }));

    let metric = "orders";
    const fmt = { orders: v => v + (v === 1 ? " order" : " orders"), revenue: v => money(v) };
    const chartHost = h("div", {});
    const drawChart = () => chartHost.replaceChildren(sumO ? areaChart(days, metric, fmt[metric]) : h("div", { class: "aw-empty", style: "padding:70px 20px;" }, "No orders in the last 14 days yet. They will show up here."));
    const segBtn = (key, label) => h("button", { class: key === metric ? "on" : "", onclick: e => { metric = key; e.currentTarget.parentElement.querySelectorAll("button").forEach(b => b.classList.toggle("on", b === e.currentTarget)); drawChart(); } }, label);
    chartCard.replaceChildren(h("div", { class: "td-sec" }, h("div", {}, h("div", { class: "td-h" }, "Last 14 days"), h("div", { class: "td-s" }, "Hover the line to see each day")), h("div", { class: "seg2" }, segBtn("orders", "Orders"), segBtn("revenue", "Revenue"))), chartHost);
    drawChart();

    recent.replaceChildren(
      h("div", { class: "td-sec" }, h("div", {}, h("div", { class: "td-h" }, "Recent orders"), h("div", { class: "td-s" }, "The latest things customers bought")), ordersView ? h("button", { class: "aw-btn small", onclick: go(ordersView) }, "See all") : null),
      orders.length ? h("div", { class: "td-list" }, orders.slice(0, 5).map(o => { const st = STATUS[o.status] || [o.status, ""]; return h("button", { class: "td-o", onclick: go(ordersView || "site-products") },
        h("span", { class: "av" }, String(o.name || "?").trim().charAt(0).toUpperCase()), h("span", { class: "tx" }, h("b", {}, o.name || "Customer"), h("span", {}, o.id + " · " + ago(o.at))),
        h("span", { class: "st " + st[1] }, st[0]), h("span", { class: "amt" }, money(o.total))); })) : h("div", { class: "aw-empty" }, "No orders yet. When a customer buys something it appears here."));

    // getting-started checklist (only while something is left to do)
    let map = {}; try { map = await AdminKit.Content.load(); } catch (e) { map = {}; }
    const keys = Object.keys(map);
    const items = [
      ["Make the website yours", "Change a heading or a photo", keys.some(k => !k.startsWith("data.") && !k.startsWith("site.")), () => go("site-pages")()],
      ["Arrange your collections", "Order them and pick the products", keys.includes("data.collections"), () => go("site-collections")()],
      ["Add your contact details", "Email, phone and address in the footer", keys.some(k => k.startsWith("site.")), () => { VIEW_RENDERERS["site-pages"].page = "Home.html#site-footer"; go("site-pages")(); }],
    ];
    const done = items.filter(i => i[2]).length;
    let hideTour = false; try { hideTour = localStorage.getItem("alt_admin_tour_v2") === "1"; } catch (e) { /* ignore */ }
    if (done === items.length || hideTour){
      side.replaceChildren(h("div", { class: "td-sec" }, h("div", {}, h("div", { class: "td-h" }, "You're all set"), h("div", { class: "td-s" }, "Everything on the setup list is done."))),
        h("p", { style: "font-size:13.5px;line-height:1.7;color:#55554d;" }, "Tip: open ", h("b", {}, "Website → Edit pages"), " any time. The black bar at the bottom appears when you have changes — press “Save and publish” to put them live."));
    } else {
      side.replaceChildren(h("div", { class: "td-sec" }, h("div", {}, h("div", { class: "td-h" }, "Getting started"), h("div", { class: "td-s" }, done + " of " + items.length + " done"))),
        h("div", { class: "ck-bar" }, h("i", { style: "width:" + Math.round(done / items.length * 100) + "%;" })),
        ...items.map(i => h("button", { class: "ck" + (i[2] ? " done" : ""), onclick: i[3] }, h("span", { class: "o" }, "✓"), h("span", { class: "tx" }, h("b", {}, i[0]), h("span", {}, i[1])), arrow())),
        h("button", { class: "aw-link", style: "margin-top:auto;padding-top:14px;text-align:left;", onclick: () => { try { localStorage.setItem("alt_admin_tour_v2", "1"); } catch (e) { /* ignore */ } render(); } }, "Hide this list"));
    }
  });

  /* ================================================================
     NAVIGATION — six sections, tab row for the screens inside
     ================================================================ */
  const oldItems = new Map(ADMIN_NAV.flatMap(g => g.items).filter(i => i.key).map(i => [i.key, i]));
  const I = {
    today: '<path d="M4 4h7v7H4zM13 4h7v4h-7zM13 11h7v9h-7zM4 14h7v6H4z"/>',
    web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M7 6.5h.01M10 6.5h.01"/>',
    box: '<path d="M6 8h12l-1 12H7z"/><path d="M9 8a3 3 0 016 0"/>',
    order: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.5-6 8-6s8 2 8 6"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
  };
  const L = (live, loc) => SERVER ? live : loc;
  const GROUPS = [
    { id: "today", label: "Today", icon: I.today, tabs: [["site-today", "Today"]] },
    { id: "finance", label: "Finance", icon: I.chart, tabs: [["site-fin", "Overview"], ["site-fin-store", "Store"], ["site-fin-products", "Products & prices"], ["site-fin-costs", "Costs"], ["site-fin-sales", "Sales"], ["site-fin-budget", "Budget & goal"], ["site-fin-setup", "Before launch"]] },
    { id: "website", label: "Website", icon: I.web, tabs: [["site-visual", "Visual editor"], ["site-pages", "Text & photos"], ["site-collections", "Collections"]] },
    { id: "products", label: "Products", icon: I.box, tabs: [["site-products", "All products"]] },
    { id: "orders", label: "Orders", icon: I.order, badge: c => c.orders + c.risk, tabs: [["site-orders", "Orders", c => c.orders], ["site-fraud", "Fraud shield", c => c.risk], [L("live-returns", "returns"), "Returns"], [L("live-requests", "custom-requests"), "Product requests", c => c.reqs]] },
    { id: "customers", label: "Customers", icon: I.user, badge: c => c.msgs + c.reviews, tabs: [["site-customers", "Customers"], ["site-messages", "Messages", c => c.msgs], ["site-reviews", "Reviews", c => c.reviews]] },
    { id: "settings", label: "Settings", icon: I.gear, tabs: [["site-coupons", "Discount codes"], [L("live-settings", "settings"), "Delivery & payment"], [L("live-stats", "analytics"), L("Sales overview", "Analytics")], ["inventory", "Inventory"], ["reward-vault", "Reward vault"], ["notifications", "Notifications"], ["staff", "Staff"], ["site-backup", "Backup & restore"], ["site-security", "Security"], ["href:cms.html", "Old content tool"]] },
  ].map(g => Object.assign(g, { tabs: g.tabs.filter(t => t[0].startsWith("href:") || VIEW_RENDERERS[t[0]]) })).filter(g => g.tabs.length);
  // the command palette (⌘K) lists every screen from ADMIN_NAV
  ADMIN_NAV.length = 0;
  ADMIN_NAV.push(...GROUPS.map(g => ({ group: g.label, items: g.tabs.filter(t => !t[0].startsWith("href:")).map(t => ({ key: t[0], label: t[1], icon: g.icon })) })));
  // one friendly title per screen (the tab label)
  GROUPS.forEach(g => g.tabs.forEach(t => { if (!t[0].startsWith("href:") && t[0] !== "site-today") VIEW_TITLES[t[0]] = t[1] === "All products" ? "Products" : t[1]; }));
  const groupOf = key => GROUPS.find(g => g.tabs.some(t => t[0] === key));
  const lastTab = {};

  const HELP = {
    "site-visual": "This is your real website. Click any heading, text, button or photo to change it, drag cards into place, and check how it looks on a phone. Nothing goes live until you press “Save and publish”.",
    "site-today": "", "site-pages": "Pick a page, open a section and change any text or photo. Nothing changes on your website until you press “Save and publish”.",
    "site-collections": "Collections are the groups of products on your Collections page. Reorder them, change their photos, and choose exactly which products appear and in what order.",
    "site-products": "Click a product to change its photos, price, description and where it appears. Use the switch to hide a product without deleting it.",
    "site-orders": "Every order your customers place. Click one to see what to pack, then move it to the next step — the customer sees it too.",
    "site-fraud": "Spots fake and suspicious orders — same IP address, one phone with many names, made-up details — so you can cancel them and block the sender.",
    "site-messages": "Questions customers sent through the Contact page. Reply by email, then mark them done.",
    "site-security": "Change the email and password you use to sign in to this admin.",
    "site-backup": "Back up your customers, orders, products, photos and page changes in one click, and keep a full copy of the whole website.",
    "site-fin": "Your money in one place: what you put in, what you spent, what has come back and whether you are on track for your goal.",
    "site-fin-store": "All your batches' products in one place. See which batch each belongs to, hide what you don't need, and keep a batch as an estimate while you plan.",
    "site-fin-products": "The real cost of one unit of each product, and the price it must sell at to reach your goal.",
    "site-fin-costs": "Ads, shipping, packaging, courier and every other cost. Each one is shared across your products.",
    "site-fin-sales": "Record what you sold: delivered, with the courier, or returned.",
    "site-fin-budget": "Your goal, how long you give yourself, and how much of your capital each kind of cost may use.",
    "site-fin-setup": "What you spent before the business started: website deploy, database plan, domain and other setup.",
    "site-customers": "Everyone who has bought from you, who orders the most, and who to watch out for.",
    "site-reviews": "Customers' reviews wait here until you publish them. You can pin the best ones and reply in public.",
    "site-coupons": "Codes customers type at checkout for a discount or free delivery.",
    "live-orders": "Every order your customers place. Open one to see what to pack, then update its status — the customer sees it too.", orders: "Every order your customers place. Open one to see what to pack, then update its status.",
    "live-messages": "Messages customers sent through the contact form. Mark them done when you have replied.", support: "Messages and questions from customers. Mark them done when you have replied.",
    "live-requests": "Customers asking for something you don't stock. Send a quote and keep track of each request.", "custom-requests": "Customers asking for something you don't stock. Send a quote and keep track of each request.",
    "live-returns": "Return requests from customers. Approve, refuse or record a refund.", returns: "Return requests from customers. Approve, refuse or record a refund.",
    "live-reviews": "Customer reviews wait here until you approve them. You can also reply publicly.", reviews: "Customer reviews wait here until you approve them.",
    "live-customers": "People who have bought from you.", customers: "People who have bought from you.",
    "live-coupons": "Discount codes customers can type at checkout.", coupons: "Discount codes customers can type at checkout.",
    "live-settings": "Delivery prices, the free-delivery limit and the bKash / Nagad / Rocket numbers customers pay to.",
  };

  /* ---------------- build the new top bar + page header ---------------- */
  const topbar = $("admin-topbar");
  const search = $("admin-cmdk-trigger"), bell = $("admin-notif-trigger"), avatar = $("admin-avatar"), title = $("admin-page-title");
  if (search){ const t = search.querySelector("span.text-\\[13px\\]"); if (t) t.textContent = "Search…"; search.classList.remove("ml-2"); search.removeAttribute("style"); }
  const pills = h("nav", { class: "pn", "aria-label": "Main sections" }, GROUPS.map(g => h("button", { class: "pn-i", "data-g": g.id, onclick: () => setAdminView(lastTab[g.id] || g.tabs[0][0]) },
    svg(g.icon, 17), h("span", { class: "t" }, g.label), h("span", { class: "bd", hidden: true }))));
  const menu = h("div", { class: "am", hidden: true, role: "menu" },
    h("div", { class: "who" }, h("b", {}, "Store owner"), h("span", {}, SERVER ? "Signed in to your live store" : "Working on this computer")),
    h("a", { href: "Home.html", target: "_blank", rel: "noopener", role: "menuitem" }, "View my website ↗"),
    h("button", { role: "menuitem", class: "out", onclick: () => $("admin-logout-btn").click() }, "Sign out"));
  const avWrap = h("div", { class: "am-wrap" }, avatar, menu);
  avatar.setAttribute("role", "button"); avatar.setAttribute("tabindex", "0"); avatar.setAttribute("aria-label", "Account menu");
  const toggleMenu = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  avatar.addEventListener("click", toggleMenu);
  avatar.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " "){ e.preventDefault(); toggleMenu(e); } });
  document.addEventListener("click", () => { menu.hidden = true; });
  topbar.replaceChildren(h("div", { class: "dock" },
    h("a", { class: "brand", href: "Home.html", target: "_blank", rel: "noopener", title: "Open my website" }, h("span", { class: "mk" }, "A"), h("span", { class: "nm" }, h("b", {}, "AESTHETIC"), h("span", {}, "LIFESTYLE TOUCH"))),
    pills, h("div", { class: "tr" }, search, bell, avWrap)));

  const sub = h("p", { id: "adm-sub" }), tabsEl = h("div", { id: "adm-subtabs", role: "tablist" });
  const head = h("div", { id: "adm-pagehead" }, h("div", { class: "tt" }, title, sub), tabsEl);
  content.insertBefore(head, content.firstChild);

  function paintBadges(){
    GROUPS.forEach(g => {
      const el = pills.querySelector('[data-g="' + g.id + '"] .bd'); if (!el) return;
      const n = g.badge ? g.badge(counts) : 0; el.hidden = !(n > 0); el.textContent = n > 99 ? "99+" : String(n);
    });
    tabsEl.querySelectorAll("[data-badge]").forEach(b => { const t = GROUPS.flatMap(g => g.tabs).find(t => t[0] === b.parentElement.dataset.k); const n = t && t[2] ? t[2](counts) : 0; b.hidden = !(n > 0); b.textContent = String(n); });
  }
  function paintChrome(name){
    const g = groupOf(name);
    pills.querySelectorAll(".pn-i").forEach(b => b.classList.toggle("on", !!g && b.dataset.g === g.id));
    if (g) lastTab[g.id] = name;
    tabsEl.replaceChildren(...(g && g.tabs.length > 1 ? g.tabs.map(t => t[0].startsWith("href:")
      ? h("a", { class: "st-i", href: t[0].slice(5) }, t[1], " ↗")
      : h("button", { class: "st-i" + (t[0] === name ? " on" : ""), role: "tab", "aria-selected": String(t[0] === name), "data-k": t[0], onclick: () => setAdminView(t[0]) }, t[1], h("span", { class: "bd", "data-badge": "", hidden: true }))) : []));
    tabsEl.style.display = tabsEl.children.length ? "" : "none";
    sub.textContent = HELP[name] || "";
    paintBadges();
  }

  /* leaving a screen with unsaved changes asks first */
  const baseSet = window.setAdminView;
  window.setAdminView = function(name){
    const d = AdminKit.currentDraft, cur = (document.querySelector(".admin-view.active") || {}).dataset;
    if (d && d.count() > 0 && cur && cur.view !== name){
      confirmAction({ title: "Leave without saving?", body: "You have " + d.count() + (d.count() === 1 ? " change" : " changes") + " that " + (d.count() === 1 ? "isn't" : "aren't") + " saved yet. If you leave now they will be lost.", confirmLabel: "Leave and discard", danger: true,
        onConfirm: () => { d.discard(); AdminKit.currentDraft = null; window.setAdminView(name); } });
      return;
    }
    AdminKit.currentDraft = null;
    const r = baseSet.apply(this, arguments);
    paintChrome(name); window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); getCounts();
    return r;
  };
  window.renderSidebar = function(){ paintBadges(); };
  setInterval(() => { if (!document.hidden && AdminAuth.isLoggedIn()) getCounts(true); }, 20000);

  /* land on "Today" unless the owner asked for a specific screen */
  const prevBoot = window.bootAdminShell;
  window.bootAdminShell = async function(){
    await prevBoot();
    const asked = (window.__altInitialHash || "").slice(1);
    setAdminView(asked && VIEW_RENDERERS[asked] && asked !== "overview" ? asked : "site-today");
  };
  if ($("admin-shell-root").style.display === "block"){
    const asked = (window.__altInitialHash || "").slice(1);
    setAdminView(asked && VIEW_RENDERERS[asked] && asked !== "overview" ? asked : "site-today");
  }
})();

/* Older screens draw their filter buttons as loose chips; put each run of them in the same gray pill container. */
(function(){
  const root = document.getElementById("admin-content");
  if (!root) return;
  let busy = false;
  function wrap(){
    if (busy) return; busy = true;
    root.querySelectorAll(".adm-chip").forEach(chip => {
      const parent = chip.parentElement;
      if (!parent || parent.classList.contains("chips") || chip.previousElementSibling && chip.previousElementSibling.classList.contains("adm-chip")) return;
      const box = document.createElement("div"); box.className = "chips";
      parent.insertBefore(box, chip);
      let n = box;
      for (let el = chip; el && el.classList.contains("adm-chip"); ){ const next = el.nextElementSibling; box.appendChild(el); el = next; }
    });
    busy = false;
  }
  new MutationObserver(wrap).observe(root, { childList: true, subtree: true });
  wrap();
})();
