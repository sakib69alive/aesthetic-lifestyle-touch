/* ================================================================
   WEBSITE CONTENT — read-only on the storefront. Written by cms.js's
   Website Content section (alt_cms_website_v1); every storefront page
   that wants to reflect those edits reads it from here instead of
   keeping its own copy of the defaults.
   ================================================================ */
const WEBSITE_CONTENT_KEY = "alt_cms_website_v1";
const DEFAULT_WEBSITE_CONTENT = {
  heroHeadline: "Designed to elevate everyday living.",
  heroSubtext: "We curate rare, premium lifestyle objects from designers and makers around the world — chosen for form, material, and the quiet way they improve a room.",
  heroCtaLabel: "Shop Now",
  heroFeaturedProductIds: [1, 2, 8],
  announcement: "",
  announcementActive: false,
  contactEmail: "aestheticlifestyletouch@gmail.com",
  contactPhone: "01313667726",
};
function websiteContent(){
  try { return Object.assign({}, DEFAULT_WEBSITE_CONTENT, JSON.parse(localStorage.getItem(WEBSITE_CONTENT_KEY) || "{}")); }
  catch (e) { return DEFAULT_WEBSITE_CONTENT; }
}

/* ================================================================
   EDITABLE WEBSITE (from Admin -> Edit Website)
   One flat map of overrides, key -> string:
     page.key      text of an element marked data-cms="page.key"        (applied with textContent, never as HTML)
     page.img-N    photo of an <img data-cms-img="page.img-N">          (https link, uploaded photo or, without a server, a data: image)
     data.name     structured layout as JSON: data.collections, data.hero, data.categories, data.storeorder
   With a server (config.js has an API address) the map lives in the server database and is cached in this browser for an
   instant first paint. Without a server (opening the files straight from disk) the same map lives in this browser only,
   so the admin panel and the pages can be tried out before the site goes live.
   ================================================================ */
const SITE_CONTENT_CACHE_KEY = "alt_site_content_v1";          // copy of the server's map
const SITE_CONTENT_LOCAL_KEY = "alt_site_content_local_v1";    // map used when there is no server
function siteContentServerMode(){ return typeof ALT_API !== "undefined" && ALT_API.configured(); }
/* Visual editor: the admin shows this page inside a frame with ?alt-edit in the address. In that mode the owner's
   unsaved changes (alt_preview_overlay_v1: key -> value, null = back to original) are laid over the saved content, so
   the preview shows exactly what Save would publish. */
const SITE_EDIT_MODE = (function(){ try { return window.parent !== window && /[?&]alt-edit/.test(location.search); } catch (e) { return false; } })();
const SITE_PREVIEW_KEY = "alt_preview_overlay_v1";
let _siteContentMap = null;
function siteContentMap(){
  if (_siteContentMap) return _siteContentMap;
  let m = null;
  try { m = JSON.parse(localStorage.getItem(siteContentServerMode() ? SITE_CONTENT_CACHE_KEY : SITE_CONTENT_LOCAL_KEY) || "null"); } catch (e) { m = null; }
  m = m && typeof m === "object" && !Array.isArray(m) ? m : {};
  if (SITE_EDIT_MODE){
    let o = null; try { o = JSON.parse(localStorage.getItem(SITE_PREVIEW_KEY) || "null"); } catch (e) { o = null; }
    if (o && typeof o === "object"){ m = Object.assign({}, m); Object.keys(o).forEach(k => { if (o[k] === null) delete m[k]; else m[k] = o[k]; }); }
  }
  _siteContentMap = m;
  return _siteContentMap;
}

function applySiteContent(map, root, imagesOnly){
  if (!map || typeof map !== "object") return;
  const scope = root || document;
  const nodes = (sel) => { const list = scope.querySelectorAll ? [...scope.querySelectorAll(sel)] : []; if (scope.matches && scope.matches(sel)) list.unshift(scope); return list; };
  if (!imagesOnly) nodes("[data-cms]").forEach(el => {
    const v = map[el.getAttribute("data-cms")];
    if (typeof v === "string" && v.length && el.textContent !== v) el.textContent = v;
  });
  nodes("[data-cms-img]").forEach(img => {
    const v = resolveImageUrl(map[img.getAttribute("data-cms-img")]);
    if (v && img.getAttribute("src") !== v){ img.removeAttribute("srcset"); img.src = v; }
  });
}

/* ---------------- structured layout helpers ---------------- */
const DEFAULT_COLLECTIONS = [
  { id: "co-new-arrivals", label: "New Arrivals",      desc: "Just landed — the newest additions to the edit.",   tag: "new-arrivals" },
  { id: "co-trending",     label: "Trending Now",      desc: "What everyone's adding to their cart this week.",   tag: "trending" },
  { id: "co-best-sellers", label: "Best Sellers",      desc: "The pieces that keep earning their place.",         tag: "best-sellers" },
  { id: "co-desk-setup",   label: "Luxury Desk Setup", desc: "Considered pieces for where you actually work.",    tag: "desk-setup" },
  { id: "co-room-decor",   label: "Room Aesthetics",   desc: "Small objects that change how a room feels.",       tag: "room-decor" },
  { id: "co-gadgets",      label: "Smart Gadgets",     desc: "Genuinely useful technology — nothing gimmicky.",   tag: "gadgets" },
  { id: "co-accessories",  label: "Everyday Carry",    desc: "What you reach for without thinking about it.",     tag: "accessories" },
  { id: "co-gifts",        label: "Gift Collection",   desc: "Thoughtful pieces that are hard to get wrong.",     tag: "lifestyle" },
  { id: "co-travel",       label: "Travel Essentials", desc: "Coming soon.", soon: true },
  { id: "co-gaming",       label: "Gaming Essentials", desc: "Coming soon.", soon: true },
];
const SITE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function siteJson(name){
  const raw = siteContentMap()["data." + name];
  if (typeof raw !== "string") return null;
  try { const v = JSON.parse(raw); return v && typeof v === "object" ? v : null; } catch (e) { return null; }
}
const siteStr = (v, max) => typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "";

const SiteContent = {
  reset(){ _siteContentMap = null; },
  text(key){ const v = siteContentMap()[key]; return typeof v === "string" ? v : null; },

  /* Every collection, in the order the owner chose. Built-in ones that were never touched keep their defaults. */
  collections(){
    const stored = Array.isArray(siteJson("collections")) ? siteJson("collections") : [];
    const defs = new Map(DEFAULT_COLLECTIONS.map(c => [c.id, c]));
    const out = [], seen = new Set();
    const make = (base, s) => {
      const c = Object.assign({ builtin: !!base }, base || {});
      if (s){
        if (siteStr(s.label, 60)) c.label = siteStr(s.label, 60);
        if (typeof s.desc === "string") c.desc = siteStr(s.desc, 160);
        if (typeof s.tag === "string") c.tag = SITE_ID.test(s.tag) ? s.tag : "";
        if (typeof s.soon === "boolean") c.soon = s.soon;
        if (typeof s.hidden === "boolean") c.hidden = s.hidden;
        // cover = what is stored (kept as is, so the admin can save it back); coverUrl = the address to put in an <img>
        if (typeof s.cover === "string" && resolveImageUrl(s.cover)){ c.cover = s.cover; c.coverUrl = resolveImageUrl(s.cover); }
        if (Array.isArray(s.productIds)) c.productIds = s.productIds.filter(x => typeof x === "string" || typeof x === "number").slice(0, 60);
      }
      return c;
    };
    stored.forEach(s => {
      if (!s || typeof s.id !== "string" || !SITE_ID.test(s.id) || s.id.length > 40 || seen.has(s.id)) return;
      const base = defs.get(s.id);
      if (!base && !siteStr(s.label, 60)) return;
      seen.add(s.id);
      out.push(make(base, s));
    });
    DEFAULT_COLLECTIONS.forEach(d => { if (!seen.has(d.id)) out.push(make(d, null)); });
    return out;
  },
  /* Products a collection shows: the owner's hand-picked list (in that order) or, if none, everything with its tag. */
  collectionProducts(c, all){
    const list = all || (typeof getStorefrontProducts === "function" ? getStorefrontProducts() : []);
    if (Array.isArray(c.productIds)){
      const byId = new Map(list.map(p => [String(p.id), p]));
      return c.productIds.map(id => byId.get(String(id))).filter(Boolean);
    }
    return c.tag ? list.filter(p => (p.tags || []).includes(c.tag)) : [];
  },
  /* The three products floating in the Home hero (ids), or null for the built-in picks. */
  heroProductIds(){
    const h = siteJson("hero");
    if (h && Array.isArray(h.products)){ const ids = h.products.filter(x => x !== null && x !== "" && x !== undefined).slice(0, 3); if (ids.length) return ids; }
    return null;
  },
  /* Products the owner wants first in the Store's default ("Featured") order. */
  pinnedIds(){
    const o = siteJson("storeorder");
    return o && Array.isArray(o.pinned) ? o.pinned.slice(0, 80) : [];
  },
  sortPinned(list){
    const pins = this.pinnedIds().map(String);
    if (!pins.length) return list;
    const rank = new Map(pins.map((id, i) => [id, i]));
    return list.map((p, i) => ({ p, i, r: rank.has(String(p.id)) ? rank.get(String(p.id)) : Infinity }))
      .sort((a, b) => (a.r - b.r) || (a.i - b.i)).map(x => x.p);
  },
};

/* Store filter buttons: the owner can rename, hide, reorder and add them. Updates CATEGORIES in place, once, at load. */
(function applyStoreCategories(){
  if (typeof CATEGORIES === "undefined") return;
  const stored = siteJson("categories");
  if (!Array.isArray(stored) || !stored.length) return;
  const base = CATEGORIES.slice();
  const bySlug = new Map(base.map(c => [c.slug, c]));
  const out = [], seen = new Set();
  stored.forEach(s => {
    if (!s || typeof s.slug !== "string" || !SITE_ID.test(s.slug) || s.slug.length > 30 || s.slug === "all" || seen.has(s.slug)) return;
    const label = siteStr(s.label, 30);
    const c = bySlug.get(s.slug) ? Object.assign({}, bySlug.get(s.slug)) : (label ? { label, slug: s.slug } : null);
    if (!c) return;
    if (label) c.label = label;
    c.hidden = s.hidden === true;
    seen.add(s.slug); out.push(c);
  });
  base.forEach(c => { if (c.slug !== "all" && !seen.has(c.slug)) out.push(c); });
  CATEGORIES.splice(0, CATEGORIES.length, bySlug.get("all") || { label: "All", slug: "all" }, ...out);
})();

(function(){
  if (/\/(admin|cms)\.html$/i.test(location.pathname)) return;   // the admin panel manages this data itself
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(SITE_CONTENT_CACHE_KEY) || "null"); } catch (e) { cached = null; }
  // paint photos/text before first render where possible: apply to elements as the parser adds them
  const live = (siteContentServerMode() && !SITE_EDIT_MODE) ? cached : siteContentMap();
  let observer = null;
  if (live && typeof MutationObserver === "function"){
    observer = new MutationObserver(muts => muts.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) applySiteContent(live, n, true); })));
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  const start = () => {
    if (observer) observer.disconnect();
    if (live) applySiteContent(live);
    if (!siteContentServerMode() || SITE_EDIT_MODE) return;
    ALT_API.get("/api/site-content").then(res => {
      if (!res.ok || !res.data.content) return;
      const fresh = res.data.content;
      if (JSON.stringify(fresh) === JSON.stringify(cached)) return;
      try { localStorage.setItem(SITE_CONTENT_CACHE_KEY, JSON.stringify(fresh)); } catch (e) { /* storage full */ }
      SiteContent.reset();
      applySiteContent(fresh);
      // layout (data.*) is drawn by the page's own script, and a removed override means "back to the page's own text":
      // both need one fresh load (at most 3 a minute, so it can never loop)
      const was = cached || {};
      const layoutChanged = [...new Set(Object.keys(fresh).concat(Object.keys(was)))].some(k => (k.startsWith("data.") || !(k in fresh)) && fresh[k] !== was[k]);
      if (layoutChanged){
        const key = "alt_content_reloads", now = Date.now();
        let log = [];
        try { log = JSON.parse(sessionStorage.getItem(key) || "[]").filter(t => now - t < 60000); } catch (e) { log = []; }
        if (log.length < 3){ log.push(now); try { sessionStorage.setItem(key, JSON.stringify(log)); } catch (e) { /* ignore */ } location.reload(); }
      }
    }).catch(() => {});
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
