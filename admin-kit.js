/* ================================================================
   ADMIN KIT — shared building blocks for the friendly admin screens
   (Edit Website, Collections, Products, Today).

   • Content   — read / save the editable website content. With a server (config.js has an API address) it is
                 stored on the server; without one it is stored in this browser, so everything can be tried
                 from the files on disk before the site goes live.
   • photos    — pick a photo from the computer (it is resized first), paste a link, or drop a file on it
   • pickers   — choose products from the catalog
   • lists     — drag-and-drop / arrow reordering
   • drafts    — "unsaved changes" bookkeeping + the sticky save bar
   All text typed by the owner is put into the page with textContent / DOM nodes, never as HTML.
   ================================================================ */
window.__altInitialHash = location.hash;   // the screen the owner asked for, before any other script changes the address
(function(){
  const SERVER = typeof ALT_API !== "undefined" && ALT_API.configured();

  /* ---------------- tiny DOM helper ---------------- */
  function h(tag, props, ...kids){
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})){
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "style") n.style.cssText = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else if (k === "value" || k === "checked" || k === "disabled" || k === "selected" || k === "hidden") n[k] = v;
      else n.setAttribute(k, v === true ? "" : v);
    }
    kids.flat(3).forEach(c => { if (c == null || c === false) return; n.append(c.nodeType ? c : document.createTextNode(String(c))); });
    return n;
  }
  const svg = (inner, size) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("width", size || 16); s.setAttribute("height", size || 16); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "1.8"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round"); s.innerHTML = inner; return s; };
  const ICONS = {
    up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', grip: '<circle cx="9" cy="6" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', img: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 9"/>',
  };
  const icon = (name, size) => svg(ICONS[name], size);
  const money = n => "৳" + Math.round(Number(n) || 0).toLocaleString();
  const trunc = (s, n) => { s = String(s || ""); return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s; };
  const slug = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
  const toast = msg => { if (typeof adminToast === "function") adminToast(msg); };

  /* ---------------- server calls ---------------- */
  async function api(method, path, body, headers, rawBody){
    const res = await fetch(ALT_API.base + path, {
      method, credentials: "include",
      headers: Object.assign(body && !rawBody ? { "Content-Type": "application/json" } : {}, headers || {}),
      body: rawBody ? rawBody : body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401){ try { AdminAuth.logout(); } catch (e) { /* ignore */ } location.reload(); throw new Error("signed out"); }
    let data = {};
    try { data = await res.json(); } catch (e) { /* empty body */ }
    return { ok: res.ok && data.ok !== false, status: res.status, data };
  }

  /* ---------------- website content (text, photos, layout) ---------------- */
  const Content = {
    server: SERVER,
    async load(){
      let map;
      if (SERVER){
        const res = await fetch(ALT_API.base + "/api/site-content", { credentials: "include" });
        const data = await res.json();
        if (!res.ok || !data.content) throw new Error("load failed");
        map = data.content;
        try { localStorage.setItem(SITE_CONTENT_CACHE_KEY, JSON.stringify(map)); } catch (e) { /* storage full */ }
      } else {
        try { map = JSON.parse(localStorage.getItem(SITE_CONTENT_LOCAL_KEY) || "{}") || {}; } catch (e) { map = {}; }
      }
      SiteContent.reset();
      return map;
    },
    /* changes: { key: value | null }  (null = back to the page's own default) */
    async save(changes){
      const keys = Object.keys(changes);
      if (!keys.length) return;
      if (SERVER){
        for (let i = 0; i < keys.length; i += 100){
          const part = {}; keys.slice(i, i + 100).forEach(k => { part[k] = changes[k]; });
          const res = await api("PATCH", "/api/admin/site-content", { changes: part });
          if (!res.ok) throw new Error((res.data && res.data.error) || "The server didn't accept that change.");
        }
        let map = {};
        try { map = await this.load(); } catch (e) { /* keep going */ }
        return map;
      }
      let map;
      try { map = JSON.parse(localStorage.getItem(SITE_CONTENT_LOCAL_KEY) || "{}") || {}; } catch (e) { map = {}; }
      keys.forEach(k => { if (changes[k] === null) delete map[k]; else map[k] = changes[k]; });
      const json = JSON.stringify(map);
      localStorage.setItem(SITE_CONTENT_LOCAL_KEY, json);
      if (localStorage.getItem(SITE_CONTENT_LOCAL_KEY) !== json) throw new Error("This browser's storage is full — use smaller photos, or reset some photos to the originals.");
      SiteContent.reset();
      return map;
    },
  };

  /* ---------------- photos ---------------- */
  function readAsDataURL(blob){ return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error("Couldn't read that file.")); r.readAsDataURL(blob); }); }
  async function shrink(file, maxSide, quality){
    if (!/^image\//.test(file.type) || /svg/i.test(file.type)) throw new Error("Please choose a photo (JPG, PNG or WebP).");
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("That file can't be read as a photo. Try a JPG, PNG or WebP.")); i.src = url; });
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("Couldn't prepare that photo.")), "image/jpeg", quality));
    } finally { URL.revokeObjectURL(url); }
  }
  /* Returns the value to store for a chosen file: "/api/media/<id>" (server) or a data: image (no server). */
  async function uploadPhoto(file, maxSide){
    maxSide = maxSide || 1600;
    if (SERVER){
      let blob = await shrink(file, maxSide, 0.86);
      if (blob.size > 2.8 * 1024 * 1024) blob = await shrink(file, 1200, 0.75);
      const res = await api("POST", "/api/admin/media", null, { "Content-Type": "image/jpeg" }, blob);
      if (!res.ok || !res.data.url) throw new Error((res.data && res.data.error) || "The photo couldn't be uploaded.");
      return res.data.url;
    }
    for (const [side, q] of [[maxSide, 0.82], [1200, 0.75], [900, 0.68], [700, 0.6]]){
      const dataUrl = await readAsDataURL(await shrink(file, Math.min(side, maxSide), q));
      if (dataUrl.length <= 480000) return dataUrl;
    }
    throw new Error("That photo is too big to keep in this browser. Try a smaller one, or set up the server for unlimited photos.");
  }
  /* Photo picker: big preview + Upload / Use a link / Back to original. opts: { value, original, onChange(value|null), size:"sq"|"lg", maxSide, resetLabel } */
  function imageField(opts){
    let cur = opts.value || null;
    const img = h("img", { alt: "" }), none = h("div", { class: "none" }, "No photo yet");
    const busy = h("div", { class: "busy" }, "Uploading…");
    const msg = h("div", { class: "msg", role: "alert" });
    const file = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp,image/gif", hidden: true });
    const link = h("input", { class: "field-input", placeholder: "Paste a photo link (https://…)", "aria-label": "Photo link" });
    const box = h("div", { class: "thumb" }, img, none, busy);
    const root = h("div", { class: "af-img" + (opts.size === "sq" ? " sq" : "") });
    const resetBtn = h("button", { type: "button", class: "aw-btn small", onclick: () => { cur = null; paint(); opts.onChange(null); } }, opts.resetLabel || "Back to original");
    function paint(){
      const src = resolveImageUrl(cur) || resolveImageUrl(opts.original);
      img.style.display = src ? "" : "none"; none.style.display = src ? "none" : "flex";
      if (src) img.src = typeof window.thumb === "function" ? window.thumb(src, 600) : src; else img.removeAttribute("src");
      resetBtn.style.display = cur ? "" : "none";
    }
    async function take(f){
      if (!f) return;
      msg.textContent = ""; root.classList.add("loading");
      try { cur = await uploadPhoto(f, opts.maxSide); paint(); opts.onChange(cur); }
      catch (e) { msg.textContent = e.message || "That photo didn't work."; }
      finally { root.classList.remove("loading"); file.value = ""; }
    }
    file.addEventListener("change", () => take(file.files[0]));
    ["dragenter", "dragover"].forEach(ev => box.addEventListener(ev, e => { e.preventDefault(); box.classList.add("af-drop"); }));
    ["dragleave", "drop"].forEach(ev => box.addEventListener(ev, e => { e.preventDefault(); box.classList.remove("af-drop"); if (ev === "drop" && e.dataTransfer.files[0]) take(e.dataTransfer.files[0]); }));
    box.addEventListener("click", () => file.click());
    box.style.cursor = "pointer";
    link.addEventListener("keydown", e => { if (e.key === "Enter"){ e.preventDefault(); useLink(); } });
    function useLink(){
      const v = link.value.trim();
      if (!/^https:\/\/[^\s"'<>`]+$/.test(v)){ msg.textContent = "A photo link must start with https://"; return; }
      msg.textContent = ""; cur = v; paint(); opts.onChange(cur); root.classList.remove("linking"); link.value = "";
    }
    root.append(box, h("div", { class: "acts" },
      h("div", { class: "row" },
        h("button", { type: "button", class: "aw-btn small primary", onclick: () => file.click() }, cur || opts.original ? "Change photo" : "Upload photo"),
        h("button", { type: "button", class: "aw-btn small", onclick: () => { root.classList.toggle("linking"); link.focus(); } }, "Use a link"),
        resetBtn),
      h("div", { class: "linkrow" }, link, h("button", { type: "button", class: "aw-btn small primary", onclick: useLink }, "Use")),
      msg, file));
    paint();
    root.setValue = v => { cur = v || null; paint(); };
    return root;
  }

  /* ---------------- products (both modes) ---------------- */
  const HIDDEN_STATUS = ["Draft", "Archived", "Rejected", "Review"];
  let productCache = null;
  async function loadProducts(force){
    if (productCache && !force) return productCache;
    let list;
    if (SERVER){
      const res = await api("GET", "/api/admin/products");
      if (!res.ok) throw new Error("Couldn't load products.");
      list = res.data.products.map(p => Object.assign({}, p, { imgRaw: p.img || null, img: resolveImageUrl(p.img) || "", galleryRaw: (p.gallery || []).filter(u => u !== p.img), enabled: p.enabled !== false }));
    } else {
      list = getAllProductsWithOverrides().map(p => Object.assign({}, p, {
        imgRaw: p.img || null, galleryRaw: Array.isArray(p.gallery) ? p.gallery.filter(u => u !== p.img) : [],
        enabled: !p.archived && !HIDDEN_STATUS.includes(p.status),
      }));
    }
    productCache = list;
    return list;
  }
  const clearProductCache = () => { productCache = null; };
  const productImg = p => (p && p.img && typeof window.thumb === "function") ? window.thumb(p.img, 200) : (p && p.img) || "";

  /* Choose products. opts: { title, multi, exclude:[ids], onDone(ids) } */
  async function pickProducts(opts){
    let products;
    try { products = await loadProducts(); } catch (e) { toast("Couldn't load your products."); return; }
    const excluded = new Set((opts.exclude || []).map(String));
    const chosen = new Set();
    const search = h("input", { class: "field-input", placeholder: "Search products by name…", "aria-label": "Search products" });
    const list = h("div", { class: "list" });
    const count = h("span", { class: "aw-sub", style: "flex:1;" });
    const done = h("button", { type: "button", class: "aw-btn primary", onclick: () => finish() }, "Add");
    function finish(){ close(); opts.onDone([...chosen]); }
    const back = h("div", { class: "pp-back", onclick: e => { if (e.target === back) close(); } },
      h("div", { class: "pp", role: "dialog", "aria-modal": "true", "aria-label": opts.title || "Choose products" },
        h("header", {}, h("div", { class: "aw-h", style: "margin-bottom:10px;" }, opts.title || "Choose products"), search),
        list,
        h("footer", {}, opts.multi ? [count, h("button", { type: "button", class: "aw-btn", onclick: () => close() }, "Cancel"), done] : [h("span", { class: "aw-sub", style: "flex:1;" }, "Click a product to choose it."), h("button", { type: "button", class: "aw-btn", onclick: () => close() }, "Cancel")])));
    function close(){ back.remove(); document.removeEventListener("keydown", onKey); }
    function onKey(e){ if (e.key === "Escape") close(); }
    function paint(){
      const q = search.value.trim().toLowerCase();
      const rows = products.filter(p => !q || String(p.name).toLowerCase().includes(q));
      list.replaceChildren(...(rows.length ? rows.map(p => {
        const dis = excluded.has(String(p.id));
        const row = h("div", { class: "pp-row" + (chosen.has(String(p.id)) ? " sel" : "") + (dis ? " dis" : ""), tabindex: dis ? "-1" : "0", role: "button" },
          opts.multi ? h("span", { class: "ck" }, "✓") : null,
          h("img", { class: "rl-thumb", src: productImg(p), alt: "", loading: "lazy" }),
          h("div", { class: "rl-main" }, h("b", {}, p.name), h("span", {}, money(p.salePrice || p.price) + " · " + (p.stock > 0 ? p.stock + " in stock" : "out of stock") + (p.enabled ? "" : " · hidden from store") + (dis ? " · already added" : ""))));
        const pick = () => {
          const id = String(p.id);
          if (!opts.multi){ close(); opts.onDone([p.id]); return; }
          if (chosen.has(id)) chosen.delete(id); else chosen.add(id);
          row.classList.toggle("sel", chosen.has(id)); updateCount();
        };
        row.addEventListener("click", pick);
        row.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " "){ e.preventDefault(); pick(); } });
        return row;
      }) : [h("div", { class: "aw-empty" }, "No products match.")]));
    }
    function updateCount(){ count.textContent = chosen.size ? chosen.size + " selected" : "Tick the products you want."; done.disabled = !chosen.size; done.textContent = chosen.size ? "Add " + chosen.size : "Add"; }
    search.addEventListener("input", paint);
    document.addEventListener("keydown", onKey);
    document.body.append(back);
    // ids from the catalog keep their real type (number or text) when they come back
    const realId = new Map(products.map(p => [String(p.id), p.id]));
    const origDone = opts.onDone; opts.onDone = ids => origDone(ids.map(id => realId.has(String(id)) ? realId.get(String(id)) : id));
    paint(); if (opts.multi) updateCount(); search.focus();
  }

  /* ---------------- reorderable lists (drag the grip, or use the arrows) ---------------- */
  function sortable(container, onReorder){
    let dragEl = null;
    const items = () => [...container.children].filter(c => c.hasAttribute("data-sort-id"));
    container.addEventListener("pointerdown", e => { const g = e.target.closest("[data-grip]"); const it = g && g.closest("[data-sort-id]"); if (it && it.parentElement === container) it.draggable = true; });
    container.addEventListener("pointerup", () => items().forEach(i => { if (!dragEl) i.draggable = false; }));
    container.addEventListener("dragstart", e => {
      const it = e.target.closest("[data-sort-id]");
      if (!it || it.parentElement !== container || !it.draggable) return;
      dragEl = it; it.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", it.dataset.sortId);
    });
    container.addEventListener("dragover", e => {
      if (!dragEl) return;
      e.preventDefault();
      const over = e.target.closest("[data-sort-id]");
      if (!over || over === dragEl || over.parentElement !== container) return;
      const r = over.getBoundingClientRect();
      container.insertBefore(dragEl, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    container.addEventListener("dragend", () => {
      if (!dragEl) return;
      dragEl.classList.remove("dragging"); dragEl.draggable = false; dragEl = null;
      onReorder(items().map(i => i.dataset.sortId));
    });
  }
  function move(arr, i, dir){ const j = i + dir; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; }
  function moveButtons(i, n, onMove){
    return h("div", { class: "rl-move" },
      h("button", { type: "button", "aria-label": "Move up", disabled: i === 0, onclick: () => onMove(-1) }, icon("up", 14)),
      h("button", { type: "button", "aria-label": "Move down", disabled: i === n - 1, onclick: () => onMove(1) }, icon("down", 14)));
  }
  const grip = () => h("span", { class: "rl-grip", "data-grip": "", title: "Drag to reorder", "aria-hidden": "true" }, icon("grip", 16));
  function switchEl(label, checked, onChange){
    const input = h("input", { type: "checkbox", checked: !!checked });
    input.addEventListener("change", () => onChange(input.checked));
    return h("label", { class: "aw-switch" }, input, h("span", { class: "tr" }), label ? h("span", {}, label) : null);
  }

  /* ---------------- drafts + save bar ---------------- */
  function makeDraft(initial){
    const saved = Object.assign({}, initial), pend = {}, subs = [];
    const fire = () => subs.forEach(f => f());
    const d = {
      saved, pend,
      value(key){ return key in pend ? pend[key] : (key in saved ? saved[key] : null); },
      set(key, val){ const base = key in saved ? saved[key] : null; const v = val === "" || val === undefined ? null : val; if (v === base) delete pend[key]; else pend[key] = v; fire(); },
      count: () => Object.keys(pend).length,
      changes: () => Object.assign({}, pend),
      commit(map){ if (map) { Object.keys(saved).forEach(k => delete saved[k]); Object.assign(saved, map); } else Object.keys(pend).forEach(k => { if (pend[k] === null) delete saved[k]; else saved[k] = pend[k]; }); Object.keys(pend).forEach(k => delete pend[k]); fire(); },
      discard(){ Object.keys(pend).forEach(k => delete pend[k]); fire(); },
      on(f){ subs.push(f); },
    };
    AdminKit.currentDraft = d;
    return d;
  }
  function saveBar(draft, opts){
    const txt = h("div", { class: "txt" });
    const saveBtn = h("button", { type: "button", class: "aw-btn primary" }, opts.saveLabel || "Save and publish");
    const bar = h("div", { class: "sv-bar", role: "region", "aria-label": "Unsaved changes" }, txt,
      h("button", { type: "button", class: "aw-btn", onclick: () => opts.onDiscard() }, "Discard"), saveBtn);
    const paint = () => { const n = draft.count(); bar.classList.toggle("show", n > 0); txt.replaceChildren(h("b", {}, n + (n === 1 ? " change" : " changes")), " not saved yet" + (SERVER ? "" : " — this browser only")); };
    saveBtn.addEventListener("click", async () => {
      saveBtn.disabled = true; saveBtn.textContent = "Saving…";
      try { await opts.onSave(); } catch (e) { toast(e.message || "That didn't save."); }
      finally { saveBtn.disabled = false; saveBtn.textContent = opts.saveLabel || "Save and publish"; }
    });
    draft.on(paint); paint();
    return bar;
  }
  window.addEventListener("beforeunload", e => { if (AdminKit.currentDraft && AdminKit.currentDraft.count() > 0){ e.preventDefault(); e.returnValue = ""; } });

  const skeleton = n => h("div", { class: "sk-wrap", "aria-busy": "true", "aria-label": "Loading" }, h("div", { class: "sk t" }), Array.from({ length: n || 3 }, () => h("div", { class: "sk" })));
  const AdminKit = { SERVER, skeleton, h, svg, icon, money, trunc, slug, toast, api, Content, uploadPhoto, imageField, loadProducts, clearProductCache, productImg, pickProducts, sortable, move, moveButtons, grip, switchEl, makeDraft, saveBar, currentDraft: null };
  window.AdminKit = AdminKit;
})();
