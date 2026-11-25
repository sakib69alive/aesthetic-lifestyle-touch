/* ================================================================
   ADMIN — Products, Today, and the simplified navigation
   Loaded last: it arranges every screen (the new ones and the older ones) into plain-language groups,
   adds a one-line explanation under each screen title, and warns before leaving a screen with unsaved changes.
   ================================================================ */
(function(){
  if (typeof AdminKit === "undefined") return;
  const { h, icon, money, trunc, toast, SERVER, api, imageField, uploadPhoto, loadProducts, clearProductCache, productImg, switchEl } = AdminKit;
  const content = document.getElementById("admin-content");
  const REGISTER = (key, title, render) => {
    VIEW_TITLES[key] = title; VIEW_RENDERERS[key] = render;
    content.appendChild(h("div", { class: "admin-view", "data-view": key, id: "view-" + key }));
  };
  const show = el => { el.classList.add("in"); el.querySelectorAll("[data-enter]").forEach(e => e.classList.add("in")); return el; };
  const $ = (sel, root) => (root || document).querySelector(sel);
  const asList = v => String(v || "").split(",").map(x => x.trim()).filter(Boolean);
  const num = v => (v === "" || v == null) ? null : Number(v);
  const TAGS = () => BASE_CATEGORIES.concat(CATEGORIES.filter(c => !BASE_CATEGORIES.some(b => b.slug === c.slug))).filter(c => c.slug !== "all");
  const BADGES = ["New", "Trending", "Best Seller", "Limited"];

  /* ================================================================
     PRODUCTS
     ================================================================ */
  async function saveProduct(prod, payload){
    if (SERVER){
      const res = prod ? await api("PATCH", "/api/admin/products/" + encodeURIComponent(prod.id), payload) : await api("POST", "/api/admin/products", payload);
      if (!res.ok) throw new Error((res.data && res.data.error) || "The product couldn't be saved.");
    } else {
      const patch = Object.assign({}, payload);
      if ("salePrice" in patch && patch.salePrice === null) patch.salePrice = 0;
      if ("enabled" in patch){ patch.status = patch.enabled ? "Published" : "Archived"; patch.archived = !patch.enabled; delete patch.enabled; }
      if ("img" in patch || "gallery" in patch){ patch.gallery = [patch.img].concat((patch.gallery || []).filter(u => u !== patch.img)).filter(Boolean); patch.img = patch.img || ""; }
      if (prod) updateProduct(prod.id, patch);
      else addProduct(Object.assign({ id: "a_" + Date.now(), rating: 0, reviews: 0 }, patch));
    }
    clearProductCache();
  }

  function openProductEditor(prod, afterSave){
    const isNew = !prod;
    const s = isNew
      ? { name: "", price: "", sale: "", stock: 0, tags: new Set(), badge: "", desc: "", img: null, gallery: [], brand: "Aesthetic Lifestyle Touch", colors: "", sizes: "", specs: "", enabled: true }
      : { name: prod.name || "", price: prod.price, sale: prod.salePrice || "", stock: prod.stock || 0, tags: new Set(prod.tags || []), badge: prod.badge || "", desc: prod.desc || "", img: prod.imgRaw, gallery: (prod.galleryRaw || []).slice(), brand: prod.brand || "",
          colors: (prod.colors || []).join(", "), sizes: (prod.sizes || []).join(", "), specs: Object.entries(prod.specs || {}).map(([k, v]) => k + ": " + v).join("\n"), enabled: prod.enabled !== false };
    openDrawer(isNew ? "Add a product" : "Edit product", "", " ");
    const body = $("#adm-drawer-body"), foot = $("#adm-drawer-foot");
    const msg = h("p", { class: "aw-hint", role: "alert", style: "color:var(--alt-bad);min-height:1.2em;" });

    /* photos */
    const main = imageField({ value: s.img, original: null, maxSide: 1400, resetLabel: "Remove photo", onChange: v => { s.img = v; } });
    const galBox = h("div", { class: "gal" });
    const addFile = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", multiple: true, hidden: true });
    addFile.addEventListener("change", async () => {
      for (const f of [...addFile.files]){
        if (s.gallery.length >= 8){ toast("You can add up to 8 extra photos."); break; }
        try { s.gallery.push(await uploadPhoto(f, 1400)); drawGallery(); } catch (e) { msg.textContent = e.message; }
      }
      addFile.value = "";
    });
    function drawGallery(){
      galBox.replaceChildren(...s.gallery.map((u, i) => h("div", { class: "g" }, h("img", { src: resolveImageUrl(u) || "", alt: "" }),
        h("button", { type: "button", class: "x", "aria-label": "Remove photo", onclick: () => { s.gallery.splice(i, 1); drawGallery(); } }, "×"),
        h("div", { class: "mv" }, i > 0 ? h("button", { type: "button", "aria-label": "Move earlier", onclick: () => { [s.gallery[i - 1], s.gallery[i]] = [s.gallery[i], s.gallery[i - 1]]; drawGallery(); } }, "◀") : null,
          i < s.gallery.length - 1 ? h("button", { type: "button", "aria-label": "Move later", onclick: () => { [s.gallery[i + 1], s.gallery[i]] = [s.gallery[i], s.gallery[i + 1]]; drawGallery(); } }, "▶") : null))),
        s.gallery.length < 8 ? h("div", { class: "add", role: "button", tabindex: "0", onclick: () => addFile.click() }, AdminKit.icon("plus", 18), "Add photos") : null);
    }
    drawGallery();

    /* basics */
    const inp = (key, props) => { const el = h("input", Object.assign({ class: "field-input" }, props)); el.value = s[key] ?? ""; el.addEventListener("input", () => { s[key] = el.value; }); return el; };
    const area = (key, rows) => { const el = h("textarea", { class: "field-input", rows }); el.value = s[key] || ""; el.addEventListener("input", () => { s[key] = el.value; }); return el; };
    const badgeSel = h("select", { class: "field-input" }, h("option", { value: "" }, "No label"), BADGES.concat(s.badge && !BADGES.includes(s.badge) ? [s.badge] : []).map(b => h("option", { value: b, selected: b === s.badge }, b)));
    badgeSel.addEventListener("change", () => { s.badge = badgeSel.value; });
    const chips = h("div", { class: "aw-chips" });
    const drawChips = () => chips.replaceChildren(...TAGS().map(t => h("button", { type: "button", class: "aw-chip" + (s.tags.has(t.slug) ? " on" : ""), "aria-pressed": String(s.tags.has(t.slug)), onclick: () => { s.tags.has(t.slug) ? s.tags.delete(t.slug) : s.tags.add(t.slug); drawChips(); } }, t.label)));
    drawChips();
    const field = (label, el, hint) => h("div", { class: "aw-field" }, h("label", {}, label), el, hint ? h("p", { class: "aw-hint" }, hint) : null);
    const sec = (title, ...kids) => h("div", { style: "margin-bottom:26px;" }, h("div", { class: "aw-h", style: "margin-bottom:12px;" }, title), kids);

    const cards = isNew ? [] : productFeatures(prod).map(card => ({ ...card }));
    const cardList = h("div");
    function drawFeatures(){
      cardList.replaceChildren(...cards.map((card, index) => {
        const select = h("select", { class: "field-input", "aria-label": "Feature icon" }, Object.entries(PRODUCT_FEATURE_ICONS).map(([key]) => h("option", { value: key, selected: key === card.icon }, key)));
        const preview = h("span", { "aria-hidden": "true" });
        function paintIcon(){
          card.icon = select.value;
          preview.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">' + PRODUCT_FEATURE_ICONS[card.icon] + '</svg>';
        }
        paintIcon();
        select.onchange = paintIcon;
        const title = h("input", { class: "field-input", maxlength: "100", value: card.title, "aria-label": "Feature title", placeholder: "Feature title" });
        const description = h("textarea", { class: "field-input", maxlength: "400", "aria-label": "Feature description", placeholder: "Description" });
        description.value = card.text;
        title.oninput = () => { card.title = title.value; };
        description.oninput = () => { card.text = description.value; };
        return h("div", { class: "aw-field" }, preview, select, title, description, h("button", { type: "button", class: "aw-btn small", onclick: () => { cards.splice(index, 1); drawFeatures(); } }, "Remove card"));
      }));
    }
    drawFeatures();
    body.replaceChildren(
      sec("Photos", field("Main photo", main, "This is the picture shown in the shop and on collections. Drop a photo on it, or click it."),
        h("div", { class: "aw-field" }, h("label", {}, "More photos", h("small", { class: "aw-sub" }, "shown on the product page")), galBox, addFile)),
      sec("Basics", field("Product name", inp("name", { placeholder: "e.g. Aura Headphones", maxlength: "120" })),
        h("div", { style: "display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;" },
          field("Price (৳)", inp("price", { type: "number", min: "0", step: "0.01" })),
          field("Sale price (৳)", inp("sale", { type: "number", min: "0", step: "0.01", placeholder: "optional" })),
          field("In stock", inp("stock", { type: "number", min: "0", step: "1" }))),
        field("Label on the photo", badgeSel, "A small tag such as “New” or “Trending”. Sale products automatically show “Sale”."),
        field("Description", area("desc", 4))),
      sec("Where it appears", h("p", { class: "aw-sub", style: "margin-bottom:10px;" }, "Pick the groups this product belongs to. Collections and the Store's filter buttons use these."), chips),
      sec("Why this piece", cardList, h("button", { type: "button", class: "aw-btn small", onclick: () => { if (cards.length >= 12) return toast("Up to 12 feature cards."); cards.push({ title: "", text: "", icon: "Box" }); drawFeatures(); } }, "Add feature card")),
      sec("Visibility", switchEl("Show this product on my website", s.enabled, on => { s.enabled = on; }),
        h("p", { class: "aw-hint" }, "Switch off to hide it from customers without deleting anything.")),
      h("details", { style: "margin-bottom:10px;" }, h("summary", { style: "cursor:pointer;font-weight:500;font-size:14px;margin-bottom:14px;" }, "More details (brand, colours, sizes, specifications)"),
        field("Brand", inp("brand", { maxlength: "120" })),
        field("Colours", inp("colors", { placeholder: "#0A0A0A, #C9C2B4" }), "Colour codes separated by commas."),
        field("Sizes", inp("sizes", { placeholder: "S, M, L" }), "Separated by commas. Leave empty if the product has no sizes."),
        field("Specifications", area("specs", 5), "One per line, like “Weight: 270 g”.")),
      msg);

    const cancel = h("button", { class: "adm-btn adm-btn-ghost", onclick: () => closeDrawer() }, "Cancel");
    const save = h("button", { class: "adm-btn adm-btn-primary flex-1" }, isNew ? "Add product" : "Save changes");
    foot.replaceChildren(cancel, save);
    save.addEventListener("click", async () => {
      msg.textContent = "";
      const price = Number(s.price), stock = Math.floor(Number(s.stock) || 0), sale = s.sale === "" ? null : Number(s.sale);
      if (!String(s.name).trim()) return void (msg.textContent = "Give the product a name.");
      if (!(price > 0)) return void (msg.textContent = "Enter a price above 0.");
      if (sale !== null && !(sale > 0 && sale < price)) return void (msg.textContent = "The sale price must be lower than the price (or leave it empty).");
      if (stock < 0) return void (msg.textContent = "Stock can't be negative.");
      const specs = {}; String(s.specs).split("\n").forEach(line => { const i = line.indexOf(":"); if (i > 0 && line.slice(i + 1).trim()) specs[line.slice(0, i).trim()] = line.slice(i + 1).trim(); });
      if (cards.some(card => !card.title.trim() || !card.text.trim())) return void (msg.textContent = "Enter a title and description for each feature card.");
      const payload = { features: cards, name: String(s.name).trim(), price, salePrice: sale, stock, enabled: s.enabled, brand: String(s.brand).trim(), img: s.img || null, gallery: [s.img].concat(s.gallery).filter(Boolean), desc: String(s.desc).trim(), tags: [...s.tags], badge: s.badge || null, colors: asList(s.colors), sizes: asList(s.sizes), specs };
      save.disabled = true; save.textContent = "Saving…";
      try { await saveProduct(prod, payload); closeDrawer(); toast(isNew ? "Product added." : "Product saved."); afterSave && afterSave(); }
      catch (e) { msg.textContent = e.message; }
      finally { save.disabled = false; save.textContent = isNew ? "Add product" : "Save changes"; }
    });
  }
  window.AdminKit.openProductEditor = openProductEditor;

  REGISTER("site-products", "Products", async function render(){
    const root = document.getElementById("view-site-products");
    root.replaceChildren(AdminKit.skeleton(3));
    let products;
    try { products = await loadProducts(true); } catch (e) { root.replaceChildren(h("div", { class: "aw-card aw-empty" }, h("p", { style: "margin-bottom:12px;" }, SERVER ? "Couldn't reach the server. Check that it is running and try again." : "Couldn't load products."), h("button", { class: "aw-btn primary", onclick: render }, "Try again"))); return; }
    const st = render.state || (render.state = { q: "", f: "all" });
    const productBatches = new Map();
    let batchFallback = "Batch information unavailable";
    if (window.AdminFinance) {
      const finance = window.AdminFinance.Fin;
      try {
        await finance.load();
        for (const batch of finance.data.batches) {
          const ids = new Set(batch.products.map(item => item.webId).filter(id => id != null && id !== "").map(String));
          for (const id of ids) {
            if (!productBatches.has(id)) productBatches.set(id, []);
            productBatches.get(id).push(batch.name + (batch.status === "planning" ? " (planned)" : ""));
          }
        }
        batchFallback = "No batch linked";
      } catch { /* Keep the catalog accessible if Finance cannot load. */ }
    }
    const grid = h("div", { class: "pm-grid" }), count = h("span", { class: "aw-sub" });
    const FILTERS = [["all", "All products"], ["visible", "Showing on website"], ["hidden", "Hidden"], ["low", "Running low (≤ 5)"], ["out", "Out of stock"]];
    const search = h("input", { class: "adm-input", placeholder: "Search products…", style: "min-width:220px;flex:1;max-width:340px;", "aria-label": "Search products" }); search.value = st.q;
    const filterBar = h("div", { class: "chips", role: "tablist", "aria-label": "Filter products" });
    const COUNT = { all: p => true, visible: p => p.enabled, hidden: p => !p.enabled, low: p => p.stock > 0 && p.stock <= 5, out: p => p.stock === 0 };
    function paintFilters(){ filterBar.replaceChildren(...FILTERS.map(([v, l]) => h("button", { class: "aw-chip" + (st.f === v ? " on" : ""), role: "tab", "aria-selected": String(st.f === v), onclick: () => { st.f = v; paintFilters(); drawCards(); } }, l.replace(" (≤ 5)", ""), h("span", { class: "n" }, String(products.filter(COUNT[v]).length))))); }
    const quick = async (p, patch, okMsg) => { try { await saveProduct(p, patch); Object.assign(p, patch.stock !== undefined ? { stock: patch.stock } : {}, patch.enabled !== undefined ? { enabled: patch.enabled } : {}); toast(okMsg); drawCards(); } catch (e) { toast(e.message); drawCards(); } };
    function card(p){
      const tags = h("div", { class: "tags" }, !p.enabled ? h("span", { class: "aw-tag bad" }, "Hidden") : null, p.enabled && p.stock === 0 ? h("span", { class: "aw-tag bad" }, "Out of stock") : p.enabled && p.stock <= 5 ? h("span", { class: "aw-tag edited" }, "Low stock") : null, p.salePrice ? h("span", { class: "aw-tag good" }, "Sale") : null);
      const stock = h("input", { class: "adm-input", type: "number", min: "0", value: p.stock, "aria-label": "Stock for " + p.name });
      stock.addEventListener("change", () => { const v = Math.max(0, Math.floor(Number(stock.value) || 0)); quick(p, { stock: v }, "Stock updated."); });
      return h("article", { class: "pm-card" + (p.enabled ? "" : " hidden") },
        h("div", { class: "ph", onclick: () => open(p) }, p.img ? h("img", { src: productImg(p), alt: "", loading: "lazy" }) : h("div", { class: "aw-empty" }, "No photo"), tags),
        h("div", { class: "info" }, h("div", { class: "nm", onclick: () => open(p) }, p.name),
          h("div", { class: "aw-sub" }, productBatches.has(String(p.id)) ? "Batch: " + productBatches.get(String(p.id)).join(", ") : batchFallback),
          h("div", { class: "pr" }, p.salePrice ? [h("s", {}, money(p.price)), money(p.salePrice)] : money(p.price)),
          h("div", { class: "pm-stock" }, "In stock", stock),
          h("div", { class: "aw-row", style: "justify-content:space-between;margin-top:auto;" }, switchEl("On website", p.enabled, on => quick(p, { enabled: on }, on ? "Now showing on your website." : "Hidden from your website.")),
            h("button", { class: "aw-btn small primary", onclick: () => open(p) }, "Edit"))));
    }
    const open = p => openProductEditor(p, () => render());
    function drawCards(){
      const q = st.q.trim().toLowerCase();
      const rows = products.filter(p => (!q || String(p.name).toLowerCase().includes(q)) && ({ all: true, visible: p.enabled, hidden: !p.enabled, low: p.stock > 0 && p.stock <= 5, out: p.stock === 0 })[st.f]);
      count.textContent = rows.length + (rows.length === 1 ? " product" : " products");
      grid.replaceChildren(...(rows.length ? rows.map(card) : [h("div", { class: "aw-card aw-empty", style: "grid-column:1/-1;" }, products.length ? "No products match." : "No products yet — add your first one.")]));
    }
    search.addEventListener("input", () => { st.q = search.value; drawCards(); });
    paintFilters();
    drawCards();
    root.replaceChildren(show(h("div", { "data-enter": "" },
      h("div", { class: "aw-row aw-wrap", style: "margin-bottom:12px;" }, search, count, h("button", { class: "aw-btn primary", style: "margin-left:auto;", onclick: () => openProductEditor(null, () => render()) }, "+ Add a product")), h("div", { style: "margin-bottom:18px;" }, filterBar), grid)));
    if (render.openNew){ render.openNew = false; openProductEditor(null, () => render()); }
  });

})();
