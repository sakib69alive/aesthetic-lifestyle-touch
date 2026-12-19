/* ================================================================
   ADMIN — "Edit Website" and "Collections"
   Everything a visitor sees can be changed here without touching code:
   • Edit Website: every text and photo on Home, Collections, Store, About, Contact and the footer,
     the three products floating on the Home page, the Store's filter buttons and "show these first" order.
   • Collections: order, names, cover photos and the exact products (in the exact order) of every collection.
   Works with the server (changes go live for everyone) and without it (changes live in this browser, to try things out).
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined" || typeof SITE_SCHEMA === "undefined") return;
  const { h, icon, money, trunc, slug, toast, Content, imageField, loadProducts, productImg, pickProducts, sortable, move, moveButtons, grip, switchEl, makeDraft, saveBar } = AdminKit;
  const content = document.getElementById("admin-content");
  const REGISTER = (key, title, render) => {
    VIEW_TITLES[key] = title; VIEW_RENDERERS[key] = render;
    const div = h("div", { class: "admin-view", "data-view": key, id: "view-" + key });
    content.appendChild(div);
  };
  const show = el => { el.classList.add("in"); el.querySelectorAll("[data-enter]").forEach(e => e.classList.add("in")); return el; };
  const errorBox = (msg, retry) => h("div", { class: "aw-card aw-empty" }, h("p", { style: "margin-bottom:12px;" }, msg), h("button", { class: "aw-btn primary", onclick: retry }, "Try again"));
  const viewUrl = file => file + (file.includes("?") ? "&" : "?") + "preview=" + Date.now();

  /* ================================================================
     EDIT WEBSITE
     ================================================================ */
  const PAGES = [
    { file: "Home.html", name: "Home", hint: "The first page visitors see." },
    { file: "collections.html", name: "Collections", hint: "The page that shows every collection." },
    { file: "store.html", name: "Store", hint: "The full shop with filters." },
    { file: "about.html", name: "About", hint: "Your story, values and team." },
    { file: "contact.html", name: "Contact", hint: "How customers reach you." },
    { file: "Home.html#site-footer", id: "site", name: "Footer & contact info", hint: "Email, phone, hours and address shown at the bottom of every page." },
  ];
  const SITE_FIELDS = [
    { key: "site.email", label: "Email address", def: "aestheticlifestyletouch@gmail.com" },
    { key: "site.phone", label: "Phone number", def: "01313667726" },
    { key: "site.hours", label: "Opening hours", def: "Sat–Thu, 10am–7pm (GMT+6)" },
    { key: "site.address", label: "Address", def: "Dhaka, Bangladesh" },
  ];
  const SECTION_NAMES = {
    home: "Top of the page (hero)", "co-hero": "Top of the page (hero)", "store-hero": "Top of the page",
    "co-featured": "Collections grid — heading", "co-recs-wrap": "Recommendations", faq: "Questions & answers",
    "contact-form-section": "Contact form", page: "Other text on this page",
  };
  const isRealAnchor = id => id && !/^(section|header|footer|nav)-\d+$/.test(id) && id !== "page";

  function fieldLabel(f){
    if (f._label) return f._label;
    if (f.kind === "img") return "Photo" + (f.alt ? " — " + trunc(f.alt, 40) : "");
    if (f.tag === "h1") return "Main heading";
    if (/^h[2-4]$/.test(f.tag)) return "Heading";
    if (f.label) return "Small label";
    if (f.tag === "p") return "Paragraph";
    if (f.tag === "a" || f.tag === "button" || f.tag === "span") return "Button / link text";
    return "Text";
  }
  function sectionTitle(sec, i){
    if (SECTION_NAMES[sec.id]) return SECTION_NAMES[sec.id];
    const head = sec.fields.find(f => f.kind === "text" && /^h[1-3]$/.test(f.tag)) || sec.fields.find(f => f.kind === "text");
    return head && head.def ? trunc(head.def, 52) : "Section " + (i + 1);
  }

  REGISTER("site-pages", "Edit Website", async function render(){
    const root = document.getElementById("view-site-pages");
    root.replaceChildren(AdminKit.skeleton(3));
    let map;
    try { map = await Content.load(); } catch (e) { root.replaceChildren(errorBox(Content.server ? "Couldn't reach the server. Check that it is running and try again." : "Couldn't load.", render)); return; }
    const draft = makeDraft(map);
    let pageIdx = Math.max(0, PAGES.findIndex(p => p.file === render.page)), previewOn = render.preview !== false, phone = false;
    let openSec = null;
    const page = () => PAGES[pageIdx];

    const frame = h("iframe", { title: "Live preview of your website", loading: "lazy" });
    frame.addEventListener("load", () => { try { const d = frame.contentDocument, s = d.createElement("style"); s.textContent = "html,body{scrollbar-width:none!important;-ms-overflow-style:none}::-webkit-scrollbar{display:none!important;width:0!important}"; d.head.appendChild(s); } catch (e) { /* cross-origin */ } });
    const stage = h("div", { class: "stage" }, frame);
    const phoneBtn = h("button", { class: "aw-btn small", onclick: () => { phone = !phone; preview.classList.toggle("phone", phone); phoneBtn.textContent = phone ? "Phone view" : "Computer view"; fit(); frame.src = frame.src; /* reload so the page picks its phone or computer layout */ } }, "Computer view");
    const openLink = h("a", { class: "aw-btn small", target: "_blank", rel: "noopener" }, "Open ↗");
    const preview = h("aside", { class: "aw-preview" }, h("div", { class: "frame" },
      h("div", { class: "bar" }, h("div", { class: "dots" }, h("i"), h("i"), h("i")), h("span", { class: "aw-sub", style: "flex:1;" }, "Live preview"), phoneBtn, openLink), stage));
    function setPreview(anchor){
      const f = page().file.split("#")[0];
      const url = f + (anchor ? "#" + anchor : "");
      if (frame.dataset.file !== f){ frame.dataset.file = f; frame.src = url; } else if (anchor) frame.src = url;
      openLink.href = url;
    }
    // the site is drawn at a real desktop (or phone) width and scaled down to fit the panel, so the preview looks like the real thing
    function fit(){
      const w = stage.clientWidth, hgt = stage.clientHeight; if (!w || !hgt) return;
      const W = phone ? 393 : 1280, sc = Math.min(1, w / W);
      frame.style.width = W + "px"; frame.style.height = Math.round(hgt / sc) + "px";
      frame.style.transform = "scale(" + sc + ")"; frame.style.left = Math.max(0, Math.round((w - W * sc) / 2)) + "px";
    }
    if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe(stage);
    function refreshPreview(){ const f = page().file.split("#")[0]; frame.src = viewUrl(f); }

    const main = h("div", { class: "aw-main" });
    const layout = h("div", { class: "aw-layout" + (previewOn ? " with-preview" : "") }, main, preview);
    const tabs = h("div", { class: "aw-tabs", role: "tablist" });
    const previewToggle = h("button", { class: "aw-btn small", style: "margin-left:auto;align-self:center;", onclick: () => { previewOn = render.preview = !previewOn; layout.classList.toggle("with-preview", previewOn); previewToggle.textContent = previewOn ? "Hide preview" : "Show preview"; if (previewOn) setPreview(); } }, previewOn ? "Hide preview" : "Show preview");
    const bar = saveBar(draft, {
      onSave: async () => { const map2 = await Content.save(draft.changes()); draft.commit(map2); toast(Content.server ? "Saved — your website is updated." : "Saved in this browser."); refreshPreview(); paintTabs(); renderPage(); },
      onDiscard: () => { draft.discard(); renderPage(); },
    });
    root.replaceChildren(show(h("div", { "data-enter": "" }, h("div", { style: "display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap;" }, tabs, previewToggle), layout)));

    function paintTabs(){
      tabs.replaceChildren(...PAGES.map((p, i) => {
        const keys = p.id === "site" ? SITE_FIELDS.map(f => f.key) : (SITE_SCHEMA[p.file] ? SITE_SCHEMA[p.file].sections.flatMap(s => s.fields.map(f => f.key)) : []);
        const n = keys.filter(k => k in draft.saved).length;
        return h("button", { class: "aw-tab" + (i === pageIdx ? " on" : ""), role: "tab", "aria-selected": String(i === pageIdx), onclick: () => { pageIdx = i; render.page = p.file; openSec = null; paintTabs(); renderPage(); setPreview(); } },
          p.name, n ? h("span", { class: "n", title: n + " edited" }, n) : null);
      }));
    }

    /* ---- section card ---- */
    function section({ id, title, sub, open, keys, build }){
      const body = h("div", { class: "body" });
      const chev = icon("down", 18); chev.classList.add("chev");
      const edited = keys.filter(k => k in draft.saved).length;
      const dot = h("span", { class: "aw-edited-dot", title: "Unsaved changes here" });
      const head = h("header", { tabindex: "0", role: "button", "aria-expanded": String(!!open) },
        h("div", { class: "ttl" }, h("b", {}, title), h("span", {}, sub || "")), edited ? h("span", { class: "aw-tag edited" }, edited + " changed") : null, dot, chev);
      const sec = h("section", { class: "aw-card aw-sec" + (open ? " open" : ""), "data-sec": id }, head, body);
      let built = false;
      const ensure = () => { if (!built){ built = true; body.replaceChildren(...build()); } };
      const toggle = () => {
        const o = !sec.classList.contains("open");
        sec.classList.toggle("open", o); head.setAttribute("aria-expanded", String(o));
        if (o){ ensure(); openSec = id; if (isRealAnchor(id)) setPreview(id); }
      };
      head.addEventListener("click", toggle);
      head.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " "){ e.preventDefault(); toggle(); } });
      draft.on(() => sec.classList.toggle("dirty", keys.some(k => k in draft.pend)));
      sec.classList.toggle("dirty", keys.some(k => k in draft.pend));
      if (open) ensure();
      return sec;
    }

    /* ---- one text / photo field ---- */
    function textField(f){
      const key = f.key, def = f.def;
      const cur = draft.value(key);
      const long = def.length > 90 || (cur || "").length > 90;
      const ta = h("textarea", { class: "field-input", rows: long ? (def.length > 220 ? 5 : 3) : 1, "aria-label": fieldLabel(f) });
      ta.value = cur !== null ? cur : def;
      const reset = h("button", { type: "button", class: "aw-link", style: cur !== null && cur !== def ? "" : "visibility:hidden;", onclick: () => { ta.value = def; draft.set(key, null); reset.style.visibility = "hidden"; } }, "Back to original");
      ta.addEventListener("input", () => { const v = ta.value.trim(); draft.set(key, v === def || v === "" ? null : v); reset.style.visibility = v !== def ? "visible" : "hidden"; });
      return h("div", { class: "aw-field" }, h("label", {}, h("span", {}, fieldLabel(f)), reset), ta);
    }
    function imgField(f){
      const wrap = h("div", { class: "aw-field" }, h("div", { class: "aw-lab" }, fieldLabel(f), f.alt ? null : null),
        imageField({ value: draft.value(f.key), original: f.def, maxSide: 1800, onChange: v => draft.set(f.key, v) }),
        h("p", { class: "aw-hint" }, "Tip: wide photos work best. Drop a photo on the picture or click it. We shrink big photos automatically."));
      return wrap;
    }
    const fieldEl = f => f.kind === "img" ? imgField(f) : textField(f);

    /* ---- Home: the three floating products ---- */
    function heroSection(){
      const keys = ["data.hero"];
      return section({ id: "hero-products", title: "Products floating in the hero", sub: "Pick the 3 products shown next to the headline on your Home page.", keys, open: openSec === "hero-products", build: () => {
        const wrap = h("div", {});
        const LABELS = ["Large photo (top left)", "Middle photo (right)", "Small photo (bottom)"];
        const fallback = (websiteContent().heroFeaturedProductIds || [1, 2, 8]).slice(0, 3);
        const parse = () => { try { const v = JSON.parse(draft.value("data.hero") || "null"); return v && Array.isArray(v.products) ? v.products : null; } catch (e) { return null; } };
        let products = [];
        const draw = () => {
          const picked = parse(), ids = picked || fallback, byId = new Map(products.map(p => [String(p.id), p]));
          const setSlot = (i, id) => { const next = (parse() || fallback).slice(0, 3); while (next.length < 3) next.push(null); next[i] = id; draft.set("data.hero", JSON.stringify({ products: next })); draw(); };
          wrap.replaceChildren(...[
            h("p", { class: "aw-sub", style: "margin-bottom:14px;" }, picked ? "Your choices are shown below." : "Showing the standard picks. Choose a product to replace one."),
            h("div", { class: "rl" }, [0, 1, 2].map(i => {
              const p = ids[i] != null ? byId.get(String(ids[i])) : null;
              return h("div", { class: "rl-item" },
                h("span", { class: "rl-num" }, i + 1),
                p ? h("img", { class: "rl-thumb", src: productImg(p), alt: "" }) : h("div", { class: "rl-thumb" }),
                h("div", { class: "rl-main" }, h("b", {}, p ? p.name : "Chosen automatically"), h("span", {}, LABELS[i] + (p ? " · " + money(p.salePrice || p.price) : ""))),
                h("div", { class: "rl-end" },
                  h("button", { class: "aw-btn small primary", onclick: () => pickProducts({ title: "Choose a product for slot " + (i + 1), multi: false, exclude: ids.filter((x, j) => j !== i && x != null), onDone: ([id]) => setSlot(i, id) }) }, p ? "Change" : "Choose"),
                  p && picked ? h("button", { class: "aw-btn small", onclick: () => setSlot(i, null) }, "Clear") : null));
            })),
            picked ? h("p", { style: "margin-top:12px;" }, h("button", { class: "aw-link", onclick: () => { draft.set("data.hero", null); draw(); } }, "Go back to the standard picks")) : null].filter(Boolean));
        };
        loadProducts().then(list => { products = list; draw(); }).catch(() => wrap.replaceChildren(h("p", { class: "aw-sub" }, "Couldn't load your products.")));
        return [wrap];
      }});
    }

    /* ---- Store: filter buttons ---- */
    function categoriesSection(){
      return section({ id: "store-filters", title: "Filter buttons", sub: "The row of buttons above the products (All, Tech, Desk Setup…). Rename, hide, reorder or add your own.", keys: ["data.categories"], open: openSec === "store-filters", build: () => {
        const wrap = h("div", {});
        const stored = () => { try { const v = JSON.parse(draft.value("data.categories") || "null"); return Array.isArray(v) ? v : null; } catch (e) { return null; } };
        const base = BASE_CATEGORIES.filter(c => c.slug !== "all");
        const baseBySlug = new Map(base.map(c => [c.slug, c]));
        let items = (() => {
          const s = stored(), out = [], seen = new Set();
          (s || []).forEach(x => { if (x && typeof x.slug === "string" && !seen.has(x.slug) && x.slug !== "all"){ const b = baseBySlug.get(x.slug); if (b || x.label){ seen.add(x.slug); out.push({ slug: x.slug, label: x.label || (b && b.label) || x.slug, hidden: x.hidden === true, custom: !b }); } } });
          base.forEach(b => { if (!seen.has(b.slug)) out.push({ slug: b.slug, label: b.label, hidden: false, custom: false }); });
          return out;
        })();
        const commit = () => {
          const json = JSON.stringify(items.map(i => ({ slug: i.slug, label: i.label, hidden: i.hidden })));
          const isDefault = items.length === base.length && items.every((i, n) => i.slug === base[n].slug && i.label === base[n].label && !i.hidden);
          draft.set("data.categories", isDefault ? null : json);
        };
        const addInput = h("input", { class: "field-input", placeholder: "New button name, e.g. Gifts under ৳2000", style: "flex:1;min-width:200px;" });
        const list = h("div", { class: "rl" });
        const draw = () => {
          list.replaceChildren(...items.map((it, i) => {
            const label = h("input", { class: "field-input", value: it.label, "aria-label": "Button name", maxlength: "30", style: "flex:1;min-width:120px;" });
            label.addEventListener("input", () => { it.label = label.value.trim() || it.label; commit(); });
            return h("div", { class: "rl-item", "data-sort-id": it.slug }, grip(), moveButtons(i, items.length, d => { if (move(items, i, d)){ commit(); draw(); } }),
              label,
              h("span", { class: "aw-sub", style: "min-width:90px;" }, "tag: " + it.slug),
              h("div", { class: "rl-end" }, switchEl("Show", !it.hidden, on => { it.hidden = !on; commit(); }),
                it.custom ? h("button", { class: "aw-btn small danger", onclick: () => { items.splice(i, 1); commit(); draw(); } }, "Remove") : null));
          }));
        };
        sortable(list, ids => { items = ids.map(id => items.find(i => i.slug === id)); commit(); draw(); });
        const add = () => {
          const label = addInput.value.trim(); const s = slug(label);
          if (!label || !s){ toast("Type a name for the new button first."); return; }
          if (s === "all" || items.some(i => i.slug === s)){ toast("There is already a button with that name."); return; }
          items.push({ slug: s, label, hidden: false, custom: true }); addInput.value = ""; commit(); draw();
          toast("Added. Give products the tag “" + s + "” (Products → edit → Where it appears) so they show up under it.");
        };
        addInput.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); add(); } });
        draw();
        wrap.append(list, h("div", { class: "aw-row aw-wrap", style: "margin-top:14px;" }, addInput, h("button", { class: "aw-btn primary", onclick: add }, "Add button")),
          h("p", { class: "aw-hint" }, "The “All” button is always first. A product shows under a button when it has that button's tag."));
        return [wrap];
      }});
    }

    /* ---- Store: products shown first ---- */
    function pinnedSection(){
      return section({ id: "store-first", title: "Show these products first", sub: "In the Store's default order (“Featured”), your chosen products come first, in your order.", keys: ["data.storeorder"], open: openSec === "store-first", build: () => {
        const wrap = h("div", {});
        const read = () => { try { const v = JSON.parse(draft.value("data.storeorder") || "null"); return v && Array.isArray(v.pinned) ? v.pinned.slice() : []; } catch (e) { return []; } };
        let ids = read(), products = [];
        const commit = () => draft.set("data.storeorder", ids.length ? JSON.stringify({ pinned: ids }) : null);
        const list = h("div", { class: "rl" });
        const draw = () => {
          const byId = new Map(products.map(p => [String(p.id), p]));
          list.replaceChildren(...(ids.length ? ids.map((id, i) => {
            const p = byId.get(String(id));
            return h("div", { class: "rl-item", "data-sort-id": String(id) }, grip(), h("span", { class: "rl-num" }, i + 1), moveButtons(i, ids.length, d => { if (move(ids, i, d)){ commit(); draw(); } }),
              p ? h("img", { class: "rl-thumb", src: productImg(p), alt: "" }) : h("div", { class: "rl-thumb" }),
              h("div", { class: "rl-main" }, h("b", {}, p ? p.name : "Product #" + id + " (not found)"), h("span", {}, p ? money(p.salePrice || p.price) + (p.enabled ? "" : " · hidden from store") : "")),
              h("div", { class: "rl-end" }, h("button", { class: "aw-btn small danger", onclick: () => { ids.splice(i, 1); commit(); draw(); } }, "Remove")));
          }) : [h("div", { class: "aw-empty" }, "No products pinned. The Store shows its normal order.")]));
        };
        sortable(list, order => { ids = order.map(o => (products.find(p => String(p.id) === o) || { id: o }).id); commit(); draw(); });
        loadProducts().then(l => { products = l; draw(); }).catch(() => {});
        wrap.append(list, h("div", { style: "margin-top:14px;" }, h("button", { class: "aw-btn primary", onclick: () => pickProducts({ title: "Choose products to show first", multi: true, exclude: ids, onDone: add => { ids = ids.concat(add); commit(); draw(); } }) }, "+ Add products")));
        return [wrap];
      }});
    }

    /* ---- build the sections of the current page ---- */
    function renderPage(){
      const p = page();
      main.replaceChildren();
      main.append(h("div", { class: "aw-sub", style: "margin:0 2px 16px;" }, p.hint));
      if (p.id === "site"){
        main.append(section({ id: "site", title: "Contact details", sub: "Shown in the footer of every page.", keys: SITE_FIELDS.map(f => f.key), open: true,
          build: () => SITE_FIELDS.map(f => textField({ key: f.key, kind: "text", tag: "p", def: f.def, _label: f.label })) }));
      } else {
        const extra = [];
        if (p.file === "Home.html") extra.push(heroSection());
        if (p.file === "store.html"){ extra.push(categoriesSection()); extra.push(pinnedSection()); }
        if (p.file === "collections.html") extra.push(h("div", { class: "aw-card", style: "padding:18px 20px;margin-bottom:14px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;" },
          h("div", { style: "flex:1;min-width:220px;" }, h("div", { class: "aw-h" }, "The collections themselves"), h("div", { class: "aw-sub" }, "Order, names, cover photos and which products appear in each collection.")),
          h("button", { class: "aw-btn primary", onclick: () => setAdminView("site-collections") }, "Manage collections →")));
        main.append(...extra);
        const schema = SITE_SCHEMA[p.file];
        (schema ? schema.sections : []).forEach((sec, i) => {
          const keys = sec.fields.map(f => f.key);
          const texts = sec.fields.filter(f => f.kind === "text").length, imgs = sec.fields.length - texts;
          main.append(section({ id: sec.id, title: (i === 0 && !extra.length ? "" : "") + sectionTitle(sec, i), sub: [imgs ? imgs + (imgs === 1 ? " photo" : " photos") : "", texts ? texts + (texts === 1 ? " text" : " texts") : ""].filter(Boolean).join(" · "),
            keys, open: openSec ? openSec === sec.id : (i === 0 && !extra.length), build: () => sec.fields.map(fieldEl) }));
        });
        if (!schema || !schema.sections.length) main.append(h("div", { class: "aw-empty" }, "Nothing to edit on this page yet."));
      }
      main.append(bar);
    }
    paintTabs(); renderPage(); setPreview();
  });

  /* ================================================================
     COLLECTIONS
     ================================================================ */
  REGISTER("site-collections", "Collections", async function render(){
    const root = document.getElementById("view-site-collections");
    root.replaceChildren(AdminKit.skeleton(4));
    let map, products;
    try { [map, products] = await Promise.all([Content.load(), loadProducts(true)]); } catch (e) { root.replaceChildren(errorBox(Content.server ? "Couldn't reach the server. Check that it is running and try again." : "Couldn't load.", render)); return; }
    const draft = makeDraft({ "data.collections": map["data.collections"] });
    const live = products.filter(p => p.enabled), byId = new Map(products.map(p => [String(p.id), p]));
    const TAGS = BASE_CATEGORIES.concat(CATEGORIES.filter(c => !BASE_CATEGORIES.some(b => b.slug === c.slug))).filter(c => c.slug !== "all");
    const clone = c => Object.assign({}, c, { productIds: Array.isArray(c.productIds) ? c.productIds.slice() : null });
    let items = SiteContent.collections().map(clone);
    let openId = render.open || null;
    const stash = {};   // hand-picked list kept while flipping to "automatic" and back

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
    const commit = () => {
      const data = serialize();
      const same = JSON.stringify(data) === JSON.stringify(DEFAULT_COLLECTIONS.map(d => ({ id: d.id })));
      draft.set("data.collections", same ? null : JSON.stringify(data));
    };
    const matches = c => c.soon ? [] : SiteContent.collectionProducts(c, live);
    const coverOf = c => resolveImageUrl(c.cover) || (matches(c)[0] && matches(c)[0].img) || "";

    const list = h("div", { class: "rl", style: "gap:14px;" });
    const bar = saveBar(draft, {
      onSave: async () => {
        const map2 = await Content.save(draft.changes());
        draft.commit("data.collections" in map2 ? { "data.collections": map2["data.collections"] } : {});
        toast(Content.server ? "Saved — your Collections page is updated." : "Saved in this browser.");
        items = SiteContent.collections().map(clone); draw();
      },
      onDiscard: () => { draft.discard(); items = SiteContent.collections().map(clone); draw(); },
    });
    const addInput = h("input", { class: "field-input", placeholder: "Name of a new collection, e.g. Eid Gifts", style: "flex:1;min-width:220px;" });
    function addCollection(){
      const label = addInput.value.trim();
      if (!label){ toast("Type a name for the new collection first."); return; }
      let id = "co-" + slug(label).slice(0, 34) || "co-new", n = 2; const base = id;
      while (items.some(c => c.id === id)) id = base + "-" + n++;
      items.push({ id, label, desc: "", tag: "", soon: false, hidden: false, cover: "", productIds: [], builtin: false });
      openId = id; addInput.value = ""; commit(); draw();
      setTimeout(() => { const el = list.querySelector('[data-sort-id="' + id + '"]'); if (el) el.scrollIntoView({ behavior: "smooth", block: "center" }); }, 50);
    }
    addInput.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); addCollection(); } });

    function itemEl(c, i){
      const n = matches(c).length, auto = !Array.isArray(c.productIds);
      const open = openId === c.id;
      const status = c.hidden ? h("span", { class: "aw-tag bad" }, "Hidden") : c.soon ? h("span", { class: "aw-tag" }, "Coming soon") : (!n ? h("span", { class: "aw-tag edited" }, "No products — shows as “coming soon”") : null);
      const cover = coverOf(c);
      const head = h("div", { class: "co-head" }, grip(), moveButtons(i, items.length, d => { if (move(items, i, d)){ commit(); draw(); } }),
        cover ? h("img", { class: "rl-thumb", src: window.thumb ? window.thumb(cover, 160) : cover, alt: "" }) : h("div", { class: "rl-thumb" }),
        h("div", { class: "rl-main" }, h("b", { "data-name": "" }, c.label), h("span", {}, c.soon ? "Coming soon" : n + (n === 1 ? " product" : " products") + " · " + (auto ? (c.tag ? "automatic (tag “" + c.tag + "”)" : "no products chosen") : "hand-picked"))),
        h("div", { class: "rl-end" }, status, switchEl("Show", !c.hidden, on => { c.hidden = !on; commit(); draw(); }),
          h("button", { class: "aw-btn small" + (open ? "" : " primary"), onclick: () => { openId = open ? null : c.id; render.open = openId; draw(); } }, open ? "Close" : "Edit")));
      const el = h("div", { class: "co-item" + (open ? " open" : "") + (c.hidden ? " off" : ""), "data-sort-id": c.id }, head);
      if (open) el.append(body(c, head));
      return el;
    }

    function body(c, head){
      const nameIn = h("input", { class: "field-input", value: c.label, maxlength: "60", "aria-label": "Collection name" });
      nameIn.addEventListener("input", () => { c.label = nameIn.value.trim() || c.label; const b = head.querySelector("[data-name]"); if (b) b.textContent = c.label; commit(); });
      const descIn = h("textarea", { class: "field-input", rows: "2", maxlength: "160", "aria-label": "Description" }); descIn.value = c.desc || "";
      descIn.addEventListener("input", () => { c.desc = descIn.value.trim(); commit(); });
      const first = matches(Object.assign({}, c, { cover: "" }))[0];
      const left = h("div", {},
        h("div", { class: "aw-field" }, h("label", {}, "Name"), nameIn),
        h("div", { class: "aw-field" }, h("label", {}, "Short description", h("small", {}, "shown above the products")), descIn),
        h("div", { class: "aw-field" }, h("div", { class: "aw-lab" }, "Cover photo", h("small", {}, "the square on the Collections page")),
          imageField({ value: c.cover, original: first && first.img, size: "sq", maxSide: 1200, resetLabel: "Use first product's photo", onChange: v => { c.cover = v || ""; commit(); draw(); } })),
        h("div", { class: "aw-field", style: "display:flex;flex-direction:column;gap:10px;" },
          switchEl("Show this collection on my website", !c.hidden, on => { c.hidden = !on; commit(); draw(); }),
          switchEl("Mark as “Coming soon” (no products needed)", !!c.soon, on => { c.soon = on; commit(); draw(); })));

      /* products */
      const prodBox = h("div", {});
      const drawProducts = () => {
        const auto = !Array.isArray(c.productIds);
        const modeSeg = h("div", { class: "seg", role: "group", "aria-label": "How products are chosen" },
          h("button", { type: "button", class: auto ? "on" : "", onclick: () => { if (auto) return; stash[c.id] = c.productIds; c.productIds = null; commit(); draw(); } }, "Automatic"),
          h("button", { type: "button", class: auto ? "" : "on", onclick: () => { if (!auto) return; c.productIds = stash[c.id] || SiteContent.collectionProducts(c, live).map(p => p.id); commit(); draw(); } }, "I'll choose"));
        prodBox.replaceChildren(h("div", { class: "aw-lab", style: "margin-bottom:10px;" }, "Products in this collection", modeSeg));
        if (auto){
          const sel = h("select", { class: "field-input", "aria-label": "Show every product with this tag" },
            h("option", { value: "" }, "— choose a tag —"), TAGS.map(t => h("option", { value: t.slug, selected: t.slug === c.tag }, t.label + " (" + t.slug + ")")));
          sel.addEventListener("change", () => { c.tag = sel.value; commit(); draw(); });
          const m = SiteContent.collectionProducts(c, live);
          prodBox.append(h("p", { class: "aw-sub", style: "margin-bottom:8px;" }, "Shows every product that has this tag, in the store's normal order."), sel,
            h("p", { class: "aw-hint" }, m.length ? m.length + " products match: " + trunc(m.map(p => p.name).join(", "), 120) : "No products have this tag yet."),
            h("p", { class: "aw-hint" }, "Want a specific product order? Switch to “I'll choose”."));
          return;
        }
        const ids = c.productIds;
        const pl = h("div", { class: "rl" });
        const lines = ids.map((id, i) => {
          const p = byId.get(String(id));
          return h("div", { class: "rl-item", "data-sort-id": String(id) }, grip(), h("span", { class: "rl-num" }, i + 1), moveButtons(i, ids.length, d => { if (move(ids, i, d)){ commit(); draw(); } }),
            p ? h("img", { class: "rl-thumb", src: productImg(p), alt: "" }) : h("div", { class: "rl-thumb" }),
            h("div", { class: "rl-main" }, h("b", {}, p ? p.name : "Product #" + id + " (removed)"), h("span", {}, p ? money(p.salePrice || p.price) + (p.enabled ? "" : " · hidden from store") : "not in your catalog any more")),
            h("div", { class: "rl-end" }, h("button", { class: "aw-btn small danger", "aria-label": "Remove from collection", onclick: () => { ids.splice(i, 1); commit(); draw(); } }, "Remove")));
        });
        pl.append(...(lines.length ? lines : [h("div", { class: "aw-empty" }, "No products yet. Add some below.")]));
        sortable(pl, order => { c.productIds = order.map(o => (products.find(p => String(p.id) === o) || { id: o }).id); commit(); draw(); });
        prodBox.append(h("p", { class: "aw-sub", style: "margin-bottom:10px;" }, "Drag the dots (or use the arrows) to set the order. The first 4 show on the Collections page; “View All” shows the rest."), pl,
          h("div", { style: "margin-top:12px;" }, h("button", { class: "aw-btn primary", onclick: () => pickProducts({ title: "Add products to “" + c.label + "”", multi: true, exclude: ids, onDone: add => { c.productIds = ids.concat(add); commit(); draw(); } }) }, "+ Add products")));
      };
      drawProducts();
      const foot = h("div", { class: "aw-row aw-wrap", style: "margin-top:18px;padding-top:16px;border-top:1px solid var(--alt-border);" },
        h("a", { class: "aw-btn small", href: "collections.html#" + c.id, target: "_blank", rel: "noopener" }, "See it on my website ↗"),
        c.builtin ? h("span", { class: "aw-sub" }, "Built-in collections can be hidden but not deleted.") : h("button", { class: "aw-btn small danger", style: "margin-left:auto;", onclick: () => confirmAction({ title: "Delete “" + c.label + "”?", body: "The collection disappears from your website. Your products are not affected.", confirmLabel: "Delete", danger: true, onConfirm: () => { items = items.filter(x => x.id !== c.id); openId = null; commit(); draw(); } }) }, "Delete collection"));
      return h("div", { class: "co-body" }, h("div", { class: "co-cols" }, left, prodBox), foot);
    }

    function draw(){
      list.replaceChildren(...items.map(itemEl));
    }
    sortable(list, order => { items = order.map(id => items.find(c => c.id === id)); commit(); draw(); });
    draw();

    root.replaceChildren(show(h("div", { "data-enter": "" },
      h("div", { class: "aw-row aw-wrap", style: "margin-bottom:18px;" },
        h("div", { style: "flex:1;min-width:240px;" }, h("div", { class: "aw-h" }, items.length + " collections"), h("div", { class: "aw-sub" }, "Drag the dots (or use the arrows) to reorder. The order here is the order on your Collections page.")),
        h("a", { class: "aw-btn", href: "collections.html", target: "_blank", rel: "noopener" }, "View Collections page ↗")),
      list,
      h("div", { class: "aw-card", style: "padding:16px 18px;margin-top:16px;display:flex;gap:10px;flex-wrap:wrap;align-items:center;" }, h("b", { style: "font-weight:500;" }, "Add a collection"), addInput, h("button", { class: "aw-btn primary", onclick: addCollection }, "Add")),
      h("p", { style: "margin-top:14px;" }, h("button", { class: "aw-link", onclick: () => confirmAction({ title: "Go back to the original collections?", body: "Names, photos, order and product choices you changed (and any collection you added) are removed once you press Save.", confirmLabel: "Reset", danger: true, onConfirm: () => { items = DEFAULT_COLLECTIONS.map(d => Object.assign({ builtin: true, productIds: null }, d)); draft.set("data.collections", null); draw(); } }) }, "Reset all collections to the original ten")),
      bar)));
  });
})();
