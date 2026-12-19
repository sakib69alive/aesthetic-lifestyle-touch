/* ================================================================
   ADMIN — VISUAL EDITOR
   The real website in a frame (computer or phone). Click any text, photo, button, collection or product to edit
   it in the panel on the right; drag collection cards and product cards to reorder them, or drag a product from the
   tray onto a collection. Nothing goes live until "Save and publish" — the preview already shows the unsaved result.
   The page inside the frame (site-edit-frame.js) only reports clicks and drops; this file owns the draft.
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined" || typeof SITE_SCHEMA === "undefined") return;
  const { h, svg, icon, money, trunc, toast, imageField, loadProducts, productImg, pickProducts, sortable, move, moveButtons, grip, switchEl, makeDraft, saveBar, Content, skeleton, SERVER } = AdminKit;
  const content = document.getElementById("admin-content");
  const $ = (sel, root) => (root || document).querySelector(sel);
  VIEW_TITLES["site-visual"] = "Visual editor";
  content.appendChild(h("div", { class: "admin-view", "data-view": "site-visual", id: "view-site-visual" }));

  const PAGES = [["Home.html", "Home"], ["collections.html", "Collections"], ["store.html", "Store"], ["about.html", "About"], ["contact.html", "Contact"]];
  const DEVICES = { desktop: { w: 1280, label: "Computer", path: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>' }, phone: { w: 393, label: "Phone", path: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>' } };
  const OVERLAY_KEY = "alt_preview_overlay_v1";
  const DEFS = new Map();   // content key -> original text / photo of the page
  Object.values(SITE_SCHEMA).forEach(p => p.sections.forEach(s => s.fields.forEach(f => DEFS.set(f.key, f))));

  VIEW_RENDERERS["site-visual"] = async function render(){
    const root = $("#view-site-visual");
    if (render.cleanup) render.cleanup();
    root.replaceChildren(skeleton(3));
    let map, products;
    try { [map, products] = await Promise.all([Content.load(), loadProducts(true)]); }
    catch (e) { root.replaceChildren(h("div", { class: "aw-card aw-empty" }, h("p", { style: "margin-bottom:12px;" }, SERVER ? "Couldn't reach the server. Check that it is running and try again." : "Couldn't load."), h("button", { class: "aw-btn primary", onclick: render }, "Try again"))); return; }
    try { localStorage.removeItem(OVERLAY_KEY); } catch (e) { /* ignore */ }

    const draft = makeDraft(map);
    const live = () => products.filter(p => p.enabled);
    const byId = new Map(products.map(p => [String(p.id), p]));
    const realId = id => (byId.has(String(id)) ? byId.get(String(id)).id : id);
    const clone = c => Object.assign({}, c, { productIds: Array.isArray(c.productIds) ? c.productIds.slice() : null });
    let items = SiteContent.collections().map(clone);
    let pageIdx = Math.max(0, PAGES.findIndex(p => p[0] === render.page)), device = render.device || "desktop";
    let sel = null, ready = false;
    const past = [], future = [];

    /* ---------------- history (undo / redo) ---------------- */
    const snap = () => JSON.stringify({ pend: draft.changes(), items });
    function remember(){ past.push(snap()); if (past.length > 60) past.shift(); future.length = 0; paintHistory(); }
    function restore(s){ const o = JSON.parse(s); draft.discard(); Object.keys(o.pend).forEach(k => draft.set(k, o.pend[k])); items = o.items; sync(); reloadFrame(); if (sel) showPanel(sel); }
    const undo = () => { if (!past.length) return; future.push(snap()); restore(past.pop()); paintHistory(); };
    const redo = () => { if (!future.length) return; past.push(snap()); restore(future.pop()); paintHistory(); };

    /* ---------------- the frame ---------------- */
    const frame = h("iframe", { title: "Your website — click anything to edit it" });
    frame.addEventListener("load", () => { try { const d = frame.contentDocument, s = d.createElement("style"); s.textContent = "html,body{scrollbar-width:none!important;-ms-overflow-style:none}::-webkit-scrollbar{display:none!important;width:0!important}"; d.head.appendChild(s); } catch (e) { /* cross-origin */ } });
    const dev = h("div", { class: "vx-dev" }, frame);
    const stage = h("div", { class: "vx-stage" }, dev);
    function fit(){
      const w = stage.clientWidth, hgt = stage.clientHeight; if (!w || !hgt) return;
      const D = DEVICES[device], pad = device === "phone" ? 12 : 0, total = D.w + pad * 2;
      /* phone = iPhone 14 Pro (393 x 852), always that exact size, scaled down to fit the stage */
      const s = device === "phone" ? Math.min(1, (w - 24) / total, (hgt - 24) / (852 + pad * 2)) : Math.min(1, (w - 24) / total);
      const innerH = device === "phone" ? 852 : Math.round((hgt - 24) / s) - pad * 2;
      dev.className = "vx-dev " + device;
      dev.style.width = D.w + "px"; dev.style.height = innerH + "px"; dev.style.padding = pad + "px";
      dev.style.transform = "scale(" + s + ")"; dev.style.left = Math.max(12, Math.round((w - total * s) / 2)) + "px";
      frame.style.width = D.w + "px"; frame.style.height = innerH + "px";
    }
    if (typeof ResizeObserver === "function"){ const ro = new ResizeObserver(fit); ro.observe(stage); render.cleanup = () => ro.disconnect(); }
    const pageFile = () => PAGES[pageIdx][0];
    let reloadTimer = null;
    function loadFrame(){ ready = false; frame.src = pageFile() + "?alt-edit=1&v=" + Date.now(); }
    function reloadFrame(delay){ clearTimeout(reloadTimer); reloadTimer = setTimeout(loadFrame, delay || 60); }
    const sync = () => { try { localStorage.setItem(OVERLAY_KEY, JSON.stringify(draft.changes())); } catch (e) { /* storage full */ } };
    draft.on(sync);
    const tell = m => { try { frame.contentWindow.postMessage(Object.assign({ alt: 1 }, m), "*"); } catch (e) { /* not loaded */ } };

    /* ---------------- collections model (same rules as the Collections screen) ---------------- */
    const serialize = () => items.map(c => {
      const base = DEFAULT_COLLECTIONS.find(d => d.id === c.id), o = { id: c.id };
      if (!base || c.label !== base.label) o.label = c.label;
      if (!base || c.desc !== base.desc) o.desc = c.desc;
      if (!base || (c.tag || "") !== (base.tag || "")) o.tag = c.tag || "";
      if (!base || !!c.soon !== !!base.soon) o.soon = !!c.soon;
      if (c.hidden) o.hidden = true;
      if (c.cover) o.cover = c.cover;
      if (Array.isArray(c.productIds)) o.productIds = c.productIds;
      return o;
    });
    function commitCollections(){
      const data = serialize(), same = JSON.stringify(data) === JSON.stringify(DEFAULT_COLLECTIONS.map(d => ({ id: d.id })));
      draft.set("data.collections", same ? null : JSON.stringify(data));
    }
    const ensureManual = c => { if (!Array.isArray(c.productIds)) c.productIds = SiteContent.collectionProducts(c, live()).map(p => p.id); };
    const collection = id => items.find(c => c.id === id);
    const readJson = key => { try { const v = JSON.parse(draft.value(key) || "null"); return v && typeof v === "object" ? v : null; } catch (e) { return null; } };

    function reorderCollections(order){
      remember();
      const vis = new Set(order), slots = []; items.forEach((c, i) => { if (vis.has(c.id)) slots.push(i); });
      const next = items.slice(); order.forEach((id, n) => { const c = collection(id); if (c && slots[n] !== undefined) next[slots[n]] = c; });
      items = next; commitCollections(); reloadFrame(1500);   // wait until you stop dragging
    }
    function moveProduct(m){
      const pid = realId(m.id), order = m.order.map(realId);
      remember();
      if (m.to === "store"){
        draft.set("data.storeorder", JSON.stringify({ pinned: order.slice(0, 80) }));
      } else {
        const to = collection(m.to); if (!to) return;
        if (m.from && m.from !== "store" && m.from !== m.to){ const src = collection(m.from); if (src){ ensureManual(src); src.productIds = src.productIds.filter(x => String(x) !== String(pid)); } }
        ensureManual(to);
        const rest = to.productIds.filter(x => !order.some(o => String(o) === String(x)));
        to.productIds = order.concat(rest);
        commitCollections();
      }
      reloadFrame(1500);   // dropping several products in a row refreshes the preview once, after the last one
      toast("Moved. Press “Save and publish” when you like it.");
    }

    /* ---------------- right-hand panel ---------------- */
    const panel = h("aside", { class: "vx-panel" });
    const defOf = key => DEFS.get(key) || { def: "" };
    const field = (label, el, hint) => h("div", { class: "aw-field" }, h("label", {}, label), el, hint ? h("p", { class: "aw-hint" }, hint) : null);
    const head = (title, sub, close) => h("div", { class: "vx-ph" }, h("div", {}, h("div", { class: "vx-t" }, title), sub ? h("div", { class: "vx-s" }, sub) : null), close ? h("button", { class: "aw-btn small", "aria-label": "Close", onclick: () => { sel = null; tell({ type: "deselect" }); showPanel(null); } }, "Done") : null);

    function idlePanel(){
      const search = h("input", { class: "field-input", placeholder: "Search products…", "aria-label": "Search products" });
      const list = h("div", { class: "vx-tray" });
      const paint = () => {
        const q = search.value.trim().toLowerCase();
        list.replaceChildren(...live().filter(p => !q || String(p.name).toLowerCase().includes(q)).map(p => {
          const el = h("div", { class: "vx-prod", draggable: "true", title: "Drag onto a collection" }, h("img", { src: productImg(p), alt: "" }), h("div", { class: "tx" }, h("b", {}, p.name), h("span", {}, money(p.salePrice || p.price))), icon("grip", 16));
          el.addEventListener("dragstart", e => { e.dataTransfer.setData("text/alt-product", String(p.id)); e.dataTransfer.setData("text/plain", String(p.id)); e.dataTransfer.effectAllowed = "copyMove"; });
          return el;
        }));
      };
      search.addEventListener("input", paint); paint();
      panel.replaceChildren(head("Click to edit", "Everything on the page can be changed from here.", false),
        h("ul", { class: "vx-tips" },
          h("li", {}, h("b", {}, "Click"), " a heading, text, button or photo to change it."),
          h("li", {}, h("b", {}, "Drag"), " collection cards and product cards to put them where you want."),
          h("li", {}, h("b", {}, "Drag a product"), " from the list below onto a collection to add it.")),
        h("div", { class: "vx-sec" }, "Products"), search, list);
    }

    function textPanel(m){
      const d = defOf(m.key), def = d.def || m.value || "";
      const ta = h("textarea", { class: "field-input", rows: def.length > 120 ? 6 : def.length > 50 ? 3 : 2 }); ta.value = draft.value(m.key) !== null ? draft.value(m.key) : def;
      let started = false;
      const reset = h("button", { class: "aw-link", onclick: () => { remember(); ta.value = def; draft.set(m.key, null); tell({ type: "apply-text", key: m.key, value: def }); } }, "Back to original");
      ta.addEventListener("input", () => { if (!started){ remember(); started = true; } const v = ta.value.trim(); draft.set(m.key, v === def || v === "" ? null : v); tell({ type: "apply-text", key: m.key, value: v === "" ? def : ta.value }); });
      ta.addEventListener("blur", () => { started = false; });
      panel.replaceChildren(head(m.label || "Text", "Type and watch the page change.", true), field("Text", ta), h("div", {}, reset));
      setTimeout(() => ta.focus(), 50);
    }
    function imagePanel(m){
      const d = defOf(m.key);
      const orig = d.def || m.src;
      const f = imageField({ value: draft.value(m.key), original: orig, maxSide: 1800, onChange: v => { remember(); draft.set(m.key, v); tell({ type: "apply-img", key: m.key, src: resolveImageUrl(v) || orig }); } });
      panel.replaceChildren(head("Photo", d.alt || "Choose a new photo for this spot.", true), field("Photo", f, "Drop a photo on the picture or click it. We shrink big photos automatically."));
    }

    function collectionPanel(m){
      const c = collection(m.id);
      if (!c){ panel.replaceChildren(head("Collection", "This collection is hidden or gone.", true)); return; }
      const upd = (fn, delay) => { remember(); fn(); commitCollections(); reloadFrame(delay || 350); };
      const name = h("input", { class: "field-input", value: c.label, maxlength: "60" });
      const desc = h("textarea", { class: "field-input", rows: "2", maxlength: "160" }); desc.value = c.desc || "";
      let typing = false;
      const typed = fn => () => { if (!typing){ remember(); typing = true; } fn(); commitCollections(); reloadFrame(900); };
      name.addEventListener("input", typed(() => { c.label = name.value.trim() || c.label; })); desc.addEventListener("input", typed(() => { c.desc = desc.value.trim(); }));
      name.addEventListener("blur", () => { typing = false; }); desc.addEventListener("blur", () => { typing = false; });
      const first = SiteContent.collectionProducts(Object.assign({}, c, { cover: "" }), live())[0];
      const cover = imageField({ value: c.cover, original: first && first.img, size: "sq", maxSide: 1200, resetLabel: "Use first product's photo", onChange: v => upd(() => { c.cover = v || ""; }) });
      const auto = !Array.isArray(c.productIds);
      const modeSeg = h("div", { class: "seg" },
        h("button", { class: auto ? "on" : "", onclick: () => { if (!auto) upd(() => { c._stash = c.productIds; c.productIds = null; }, 100); showPanel(sel); } }, "Automatic"),
        h("button", { class: auto ? "" : "on", onclick: () => { if (auto) upd(() => { c.productIds = c._stash || SiteContent.collectionProducts(c, live()).map(p => p.id); }, 100); showPanel(sel); } }, "I'll choose"));
      const body = [head(c.label, "Collection", true),
        field("Name", name), field("Short description", desc), field("Cover photo", cover),
        h("div", { class: "aw-field", style: "display:flex;flex-direction:column;gap:10px;" },
          switchEl("Show on my website", !c.hidden, on => upd(() => { c.hidden = !on; }, 100)), switchEl("Mark as “Coming soon”", !!c.soon, on => upd(() => { c.soon = on; }, 100))),
        h("div", { class: "aw-lab", style: "margin:6px 0 10px;" }, "Products", modeSeg)];
      if (auto){
        const m2 = SiteContent.collectionProducts(c, live());
        body.push(h("p", { class: "aw-hint" }, c.tag ? "Shows every product tagged “" + c.tag + "” (" + m2.length + "). Drag a product in, or switch to “I'll choose”, to set the order yourself." : "No tag chosen. Switch to “I'll choose” and add products."));
      } else {
        const ids = c.productIds, pl = h("div", { class: "rl" });
        ids.forEach((id, i) => {
          const p = byId.get(String(id));
          pl.append(h("div", { class: "rl-item", "data-sort-id": String(id) }, grip(), moveButtons(i, ids.length, d => { upd(() => { move(ids, i, d); }, 100); showPanel(sel); }),
            p ? h("img", { class: "rl-thumb", src: productImg(p), alt: "" }) : h("div", { class: "rl-thumb" }), h("div", { class: "rl-main" }, h("b", {}, p ? p.name : "Product #" + id)),
            h("div", { class: "rl-end" }, h("button", { class: "aw-btn small danger", "aria-label": "Remove", onclick: () => { upd(() => { ids.splice(i, 1); }, 100); showPanel(sel); } }, "×"))));
        });
        sortable(pl, order => { upd(() => { c.productIds = order.map(o => realId(o)); }, 100); showPanel(sel); });
        body.push(h("p", { class: "aw-hint", style: "margin-bottom:8px;" }, "Drag to reorder. The first 4 show on the page."), ids.length ? pl : h("div", { class: "aw-empty", style: "padding:18px;" }, "No products yet."),
          h("div", { style: "margin-top:10px;" }, h("button", { class: "aw-btn primary", onclick: () => pickProducts({ title: "Add products to “" + c.label + "”", multi: true, exclude: ids, onDone: add => { upd(() => { c.productIds = ids.concat(add); }, 100); showPanel(sel); } }) }, "+ Add products")));
      }
      if (!c.builtin) body.push(h("div", { style: "margin-top:18px;" }, h("button", { class: "aw-btn small danger", onclick: () => confirmAction({ title: "Delete “" + c.label + "”?", body: "The collection disappears from your website. Products are not affected.", confirmLabel: "Delete", danger: true, onConfirm: () => { remember(); items = items.filter(x => x.id !== c.id); commitCollections(); sel = null; showPanel(null); reloadFrame(100); } }) }, "Delete collection")));
      panel.replaceChildren(...body);
    }

    function productPanel(m){
      const p = byId.get(String(m.id)), c = m.collection ? collection(m.collection) : null;
      if (!p){ panel.replaceChildren(head("Product", "Not found.", true)); return; }
      panel.replaceChildren(head(p.name, "Product", true),
        h("div", { class: "vx-pc" }, h("img", { src: productImg(p), alt: "" }), h("div", {}, h("b", {}, money(p.salePrice || p.price)), h("span", {}, p.stock > 0 ? p.stock + " in stock" : "Out of stock"))),
        h("div", { class: "dt-acts", style: "margin-top:14px;" },
          h("button", { class: "aw-btn primary", onclick: () => AdminKit.openProductEditor(p, async () => { products = await loadProducts(true); byId.clear(); products.forEach(x => byId.set(String(x.id), x)); reloadFrame(100); showPanel(sel); }) }, "Edit product details"),
          c ? h("button", { class: "aw-btn danger", onclick: () => { remember(); ensureManual(c); c.productIds = c.productIds.filter(x => String(x) !== String(p.id)); commitCollections(); reloadFrame(100); sel = null; showPanel(null); } }, "Remove from this collection") : null),
        h("p", { class: "aw-hint" }, "Details (photo, price, stock) save right away. To move this product, drag its card on the page."));
    }

    function heroPanel(m){
      const fallback = (websiteContent().heroFeaturedProductIds || [1, 2, 8]).slice(0, 3);
      const ids = () => { const o = readJson("data.hero"); return o && Array.isArray(o.products) ? o.products.slice(0, 3) : fallback.slice(); };
      const p = byId.get(String(m.id));
      const setSlot = id => { remember(); const next = ids(); while (next.length < 3) next.push(null); next[m.slot] = id; draft.set("data.hero", JSON.stringify({ products: next })); reloadFrame(100); };
      panel.replaceChildren(head("Hero product " + (m.slot + 1), "The floating photos on your Home page.", true),
        h("div", { class: "vx-pc" }, p ? h("img", { src: productImg(p), alt: "" }) : h("div", { class: "ph" }), h("div", {}, h("b", {}, p ? p.name : "—"), h("span", {}, p ? money(p.salePrice || p.price) : ""))),
        h("div", { class: "dt-acts", style: "margin-top:14px;" },
          h("button", { class: "aw-btn primary", onclick: () => pickProducts({ title: "Choose a product for this spot", multi: false, exclude: ids().filter((x, j) => j !== m.slot && x != null), onDone: ([id]) => { setSlot(id); sel = null; showPanel(null); } }) }, "Choose another product"),
          readJson("data.hero") ? h("button", { class: "aw-btn", onclick: () => { remember(); draft.set("data.hero", null); reloadFrame(100); sel = null; showPanel(null); } }, "Back to standard picks") : null));
    }

    function showPanel(m){
      if (!m) return idlePanel();
      if (m.kind === "text") return textPanel(m);
      if (m.kind === "image") return imagePanel(m);
      if (m.kind === "collection") return collectionPanel(m);
      if (m.kind === "product") return productPanel(m);
      if (m.kind === "hero") return heroPanel(m);
      idlePanel();
    }

    /* ---------------- toolbar ---------------- */
    const pages = h("div", { class: "seg" });
    const devs = h("div", { class: "seg" });
    const undoB = h("button", { class: "aw-btn small", onclick: undo, title: "Undo" }, "↶ Undo"), redoB = h("button", { class: "aw-btn small", onclick: redo, title: "Redo" }, "Redo ↷");
    const openLink = h("a", { class: "aw-btn small", target: "_blank", rel: "noopener" }, "Open page ↗");
    function paintHistory(){ undoB.disabled = !past.length; redoB.disabled = !future.length; }
    function paintBar(){
      pages.replaceChildren(...PAGES.map(([file, name], i) => h("button", { class: i === pageIdx ? "on" : "", onclick: () => { pageIdx = i; render.page = file; sel = null; paintBar(); showPanel(null); loadFrame(); } }, name)));
      devs.replaceChildren(...Object.entries(DEVICES).map(([k, d]) => h("button", { class: k === device ? "on" : "", title: d.label, "aria-label": d.label, onclick: () => { if (k === device) return; device = render.device = k; paintBar(); fit(); reloadFrame(120); /* footer/nav pick their layout at load, so reload at the new width */ } }, svg(d.path, 16), h("span", { class: "dn" }, d.label))));
      openLink.href = pageFile();
    }
    const bar = saveBar(draft, {
      onSave: async () => {
        const map2 = await Content.save(draft.changes()); draft.commit(map2); try { localStorage.removeItem(OVERLAY_KEY); } catch (e) { /* ignore */ }
        items = SiteContent.collections().map(clone); past.length = 0; future.length = 0; paintHistory(); toast(SERVER ? "Saved — your website is updated." : "Saved in this browser."); loadFrame(); showPanel(sel);
      },
      onDiscard: () => { draft.discard(); try { localStorage.removeItem(OVERLAY_KEY); } catch (e) { /* ignore */ } items = SiteContent.collections().map(clone); past.length = 0; future.length = 0; paintHistory(); sel = null; showPanel(null); loadFrame(); },
    });

    /* ---------------- messages from the page ---------------- */
    function onMsg(e){
      if (e.source !== frame.contentWindow || !e.data || !e.data.alt) return;
      const m = e.data;
      if (m.type === "ready"){ ready = true; return; }
      if (m.type === "select"){ sel = m; showPanel(m); return; }
      if (m.type === "deselect"){ sel = null; showPanel(null); return; }
      if (m.type === "reorder-collections"){ reorderCollections(m.order); return; }
      if (m.type === "move-product"){ moveProduct(m); return; }
    }
    window.addEventListener("message", onMsg);
    const prevCleanup = render.cleanup;
    render.cleanup = () => { window.removeEventListener("message", onMsg); clearTimeout(reloadTimer); if (prevCleanup) prevCleanup(); try { localStorage.removeItem(OVERLAY_KEY); } catch (e) { /* ignore */ } };

    paintBar(); paintHistory(); idlePanel();
    root.replaceChildren(h("div", { class: "in", style: "opacity:1;" },
      h("div", { class: "vx-bar" }, pages, h("div", { class: "grow" }), undoB, redoB, devs, openLink),
      h("div", { class: "vx" }, h("div", { class: "vx-main" }, stage, bar), panel)));
    fit(); setTimeout(fit, 100); loadFrame();
  };
})();
