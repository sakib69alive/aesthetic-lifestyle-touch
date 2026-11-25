/* ================================================================
   VISUAL EDITOR — the page's side of it
   Does nothing for visitors. When the admin shows this page inside its editor (a frame whose address has ?alt-edit,
   see SITE_EDIT_MODE in site-content.js) it:
     • outlines whatever can be edited under the mouse and tells the admin what was clicked (text, photo, collection,
       product, hero product) — clicks never follow links in this mode
     • lets the owner drag collection cards, and product cards (or products dragged in from the admin's product tray),
       and reports where they were dropped
     • applies live text / photo edits sent by the admin
   The page never saves anything. Every message goes to the admin page, which owns the draft and the Save button.
   ================================================================ */
(function(){
  if (typeof SITE_EDIT_MODE === "undefined" || !SITE_EDIT_MODE) return;
  const post = m => { try { window.parent.postMessage(Object.assign({ alt: 1 }, m), "*"); } catch (e) { /* no parent */ } };
  const root = document.documentElement;
  root.classList.add("alt-editing");

  /* ---------- look ---------- */
  const css = document.createElement("style");
  css.textContent = [
    "html.alt-editing, html.alt-editing *{ cursor:default !important; }",
    "html.alt-editing body{ -webkit-user-select:none; user-select:none; }",
    "#alt-hl,#alt-sel,#alt-drop,#alt-tag{ position:absolute; z-index:2147483000; pointer-events:none; display:none; box-sizing:border-box; }",
    "#alt-hl{ border:1.5px dashed rgba(17,17,17,.55); border-radius:10px; background:rgba(17,17,17,.04); }",
    "#alt-sel{ border:2px solid #111; border-radius:10px; box-shadow:0 0 0 4px rgba(17,17,17,.12); }",
    "#alt-drop{ width:4px; border-radius:4px; background:#111; box-shadow:0 0 0 3px rgba(255,255,255,.9), 0 6px 18px rgba(0,0,0,.35); }",
    "#alt-tag{ background:#111; color:#fff; font:600 11px/1 Inter,system-ui,sans-serif; padding:6px 9px; border-radius:8px; white-space:nowrap; letter-spacing:.01em; }",
    ".alt-dragging{ opacity:.35 !important; transform:scale(.97) !important; }",
    ".alt-drag-ok{ outline:2px dashed rgba(17,17,17,.35); outline-offset:6px; border-radius:12px; }",
    "#site-loader{ display:none !important; }",
  ].join("\n");
  document.head.appendChild(css);
  const mk = id => { const d = document.createElement("div"); d.id = id; root.appendChild(d); return d; };
  const hl = mk("alt-hl"), sel = mk("alt-sel"), bar = mk("alt-drop"), tag = mk("alt-tag");

  /* ---------- what is under the mouse ---------- */
  const TAGS = { h1: "Main heading", h2: "Heading", h3: "Heading", h4: "Heading", p: "Paragraph", a: "Button / link", button: "Button", span: "Text", li: "List item", label: "Label" };
  const nameOf = el => { const n = el.querySelector("h3") || el.querySelector(".co-foot span"); return n ? n.textContent.trim() : ""; };
  function describe(el){
    if (!el || !el.closest) return null;
    if (el.closest(".chip, #chip-row, [data-filter]")) return null;   // filter buttons are not part of the page content
    let t = el.closest("[data-cms-img]");
    if (t) return { kind: "image", key: t.getAttribute("data-cms-img"), src: t.currentSrc || t.src, el: t, label: "Photo" };
    t = el.closest(".float-card[data-hero-slot]");
    if (t) return { kind: "hero", slot: Number(t.dataset.heroSlot), id: t.dataset.id, el: t, label: "Hero product" };
    t = el.closest(".p-card[data-id], .pm-card[data-id]");
    if (t){ const sec = t.closest("section.co-section"); return { kind: "product", id: t.dataset.id, collection: sec ? sec.id : "", scope: t.closest("#product-grid") ? "store" : "collection", el: t, label: "Product · " + nameOf(t) }; }
    t = el.closest(".co-card[data-co]");
    if (t) return { kind: "collection", id: t.dataset.co, el: t, label: "Collection · " + nameOf(t) };
    t = el.closest("[data-cms]");
    if (t) return { kind: "text", key: t.getAttribute("data-cms"), value: t.textContent, tag: t.tagName.toLowerCase(), el: t, label: TAGS[t.tagName.toLowerCase()] || "Text" };
    t = el.closest("section.co-section");
    if (t && t.id){ const head = t.querySelector("h2") ? t.querySelector("h2").parentElement : t; return { kind: "collection", id: t.id, el: head, label: "Collection · " + (t.querySelector("p") ? t.querySelector("p").textContent.trim() : t.id) }; }
    // a photo sitting under a decorative layer: take the single editable photo of the nearest containers
    let p = el;
    for (let i = 0; i < 3 && p && p !== document.body; i++, p = p.parentElement){
      const imgs = p.querySelectorAll ? p.querySelectorAll("[data-cms-img]") : [];
      if (imgs.length === 1) return { kind: "image", key: imgs[0].getAttribute("data-cms-img"), src: imgs[0].currentSrc || imgs[0].src, el: imgs[0], label: "Photo" };
    }
    return null;
  }

  /* ---------- outlines ---------- */
  function place(box, el){
    if (!el || !document.contains(el)){ box.style.display = "none"; return; }
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2){ box.style.display = "none"; return; }
    box.style.display = "block";
    box.style.left = (r.left + window.scrollX - 3) + "px"; box.style.top = (r.top + window.scrollY - 3) + "px";
    box.style.width = (r.width + 6) + "px"; box.style.height = (r.height + 6) + "px";
  }
  function showTag(target){
    if (!target){ tag.style.display = "none"; return; }
    const r = target.el.getBoundingClientRect();
    tag.textContent = target.label; tag.style.display = "block";
    tag.style.left = Math.max(4, r.left + window.scrollX) + "px";
    tag.style.top = Math.max(4, r.top + window.scrollY - 30) + "px";
  }
  let hovered = null, selected = null, dragging = false;
  window.addEventListener("mousemove", e => {
    if (dragging) return;
    const t = describe(e.target);
    if (!t || (selected && t.el === selected.el)){ hovered = null; hl.style.display = "none"; showTag(selected); return; }
    hovered = t; place(hl, t.el); showTag(t);
  }, true);
  document.addEventListener("mouseleave", () => { hovered = null; hl.style.display = "none"; showTag(selected); });
  const refresh = () => { if (selected) place(sel, selected.el); if (hovered) place(hl, hovered.el); };
  window.addEventListener("scroll", refresh, { passive: true }); window.addEventListener("resize", refresh);
  setInterval(refresh, 600);

  /* ---------- clicking selects (and never navigates) ---------- */
  function choose(t){
    selected = t; hl.style.display = "none"; place(sel, t && t.el); showTag(t);
    if (!t) return post({ type: "deselect" });
    const r = t.el.getBoundingClientRect();
    post({ type: "select", kind: t.kind, key: t.key, id: t.id, slot: t.slot, collection: t.collection, scope: t.scope, value: t.value, tag: t.tag, src: t.src, label: t.label, y: r.top + window.scrollY });
  }
  ["click", "auxclick", "submit", "dblclick"].forEach(type => window.addEventListener(type, e => {
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    if (type === "click"){ const t = describe(e.target); choose(t); }
  }, true));
  window.addEventListener("keydown", e => { if (e.key === "Escape") choose(null); }, true);

  /* ---------- drag: collections and products ---------- */
  const COL_GRID = "#co-cards-grid", CARD = ".p-card[data-id], .pm-card[data-id]";
  function arm(){
    document.querySelectorAll(COL_GRID + " .co-card[data-co], section.co-section " + CARD + ", #product-grid " + CARD).forEach(el => { if (el.getAttribute("draggable") !== "true"){ el.setAttribute("draggable", "true"); } });
  }
  arm(); new MutationObserver(arm).observe(document.body, { childList: true, subtree: true });
  let drag = null, drop = null;
  window.addEventListener("dragstart", e => {
    const t = describe(e.target); if (!t || (t.kind !== "collection" && t.kind !== "product") || t.section){ e.preventDefault(); return; }
    drag = t; dragging = true; hl.style.display = "none"; tag.style.display = "none";
    try { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t.id); } catch (err) { /* ignore */ }
    setTimeout(() => t.el.classList.add("alt-dragging"), 0);
  }, true);
  function container(e){
    const ext = !drag && e.dataTransfer && [...(e.dataTransfer.types || [])].includes("text/alt-product");
    if (drag && drag.kind === "collection") return e.target.closest ? e.target.closest(COL_GRID) : null;
    if (!drag && !ext) return null;
    const g = e.target.closest ? e.target.closest("section.co-section [id$='-grid'], #product-grid") : null;
    if (!g) return null;
    if (g.id === "product-grid" && drag && drag.scope !== "store") return null;   // a collection's product can't be pinned from here
    return g;
  }
  function cardsOf(g){ return [...g.children].filter(c => c.matches && (c.matches(".co-card[data-co]") || c.matches(CARD)) && c !== (drag && drag.el)); }
  function indexAt(g, x, y){
    const cards = cardsOf(g);
    for (let i = 0; i < cards.length; i++){
      const r = cards[i].getBoundingClientRect();
      if (y < r.top || (y <= r.bottom && x < r.left + r.width / 2)) return i;
    }
    return cards.length;
  }
  function showBar(g, index){
    const cards = cardsOf(g), gr = g.getBoundingClientRect();
    let x, r;
    if (!cards.length){ x = gr.left + 6; r = { top: gr.top, height: 120 }; }
    else if (index < cards.length){ r = cards[index].getBoundingClientRect(); x = r.left - 8; }
    else { r = cards[cards.length - 1].getBoundingClientRect(); x = r.right + 4; }
    bar.style.display = "block"; bar.style.left = (x + window.scrollX) + "px"; bar.style.top = (r.top + window.scrollY) + "px"; bar.style.height = r.height + "px";
  }
  window.addEventListener("dragover", e => {
    const g = container(e);
    if (e.clientY < 70) window.scrollBy(0, -14); else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
    if (!g){ bar.style.display = "none"; drop = null; return; }
    e.preventDefault(); try { e.dataTransfer.dropEffect = "move"; } catch (err) { /* ignore */ }
    const index = indexAt(g, e.clientX, e.clientY); drop = { g, index }; showBar(g, index);
  }, true);
  window.addEventListener("drop", e => {
    const d = drop; bar.style.display = "none"; drop = null;
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const ownerOf = g => g.id === "product-grid" ? "store" : (g.closest("section.co-section") || {}).id;
    if (drag && drag.kind === "collection"){
      const ids = cardsOf(d.g).map(c => c.dataset.co); ids.splice(d.index, 0, drag.id);
      post({ type: "reorder-collections", order: ids });
    } else {
      let id = drag ? drag.id : ""; if (!id){ try { id = e.dataTransfer.getData("text/alt-product"); } catch (err) { id = ""; } }
      if (id){
        const order = cardsOf(d.g).map(c => c.dataset.id); order.splice(d.index, 0, id);
        post({ type: "move-product", id, from: drag ? (drag.scope === "store" ? "store" : drag.collection) : null, to: ownerOf(d.g), order });
      }
    }
  }, true);
  window.addEventListener("dragend", () => { if (drag) drag.el.classList.remove("alt-dragging"); drag = null; drop = null; dragging = false; bar.style.display = "none"; });

  /* ---------- messages from the admin ---------- */
  window.addEventListener("message", e => {
    if (e.source !== window.parent || !e.data || !e.data.alt) return;
    const m = e.data;
    if (m.type === "apply-text"){ document.querySelectorAll('[data-cms="' + CSS.escape(m.key) + '"]').forEach(el => { el.textContent = m.value; }); refresh(); }
    else if (m.type === "apply-img"){ document.querySelectorAll('[data-cms-img="' + CSS.escape(m.key) + '"]').forEach(el => { el.removeAttribute("srcset"); el.src = m.src; }); setTimeout(refresh, 300); }
    else if (m.type === "deselect"){ selected = null; sel.style.display = "none"; showTag(null); }
    else if (m.type === "scroll-to"){ window.scrollTo({ top: Math.max(0, m.y - 120), behavior: "smooth" }); }
  });

  /* keep the reading position when the admin reloads the preview after a change */
  const SCROLL_KEY = "alt_edit_scroll_v1";
  window.addEventListener("pagehide", () => { try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ p: location.pathname, y: window.scrollY })); } catch (e) { /* ignore */ } });
  window.addEventListener("load", () => {
    try { const s = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || "null"); if (s && s.p === location.pathname) setTimeout(() => window.scrollTo(0, s.y), 350); sessionStorage.removeItem(SCROLL_KEY); } catch (e) { /* ignore */ }
    post({ type: "ready", path: location.pathname.split("/").pop() });
  });
})();
