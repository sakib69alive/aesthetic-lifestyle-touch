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
   EDITABLE PAGE CONTENT (from the admin panel)
   Elements marked data-cms="page.key" (text) or data-cms-img="page.img-n" (photo) can be
   overridden from Admin -> Page Content. Overrides come from the server, are cached in this
   browser for instant paint on the next visit, and are applied with textContent / https-only
   image URLs — never as HTML. Without a server nothing changes.
   ================================================================ */
const SITE_CONTENT_CACHE_KEY = "alt_site_content_v1";
function applySiteContent(map){
  if (!map || typeof map !== "object") return;
  document.querySelectorAll("[data-cms]").forEach(el => {
    const v = map[el.getAttribute("data-cms")];
    if (typeof v === "string" && v.length && el.textContent !== v) el.textContent = v;
  });
  document.querySelectorAll("[data-cms-img]").forEach(img => {
    const v = map[img.getAttribute("data-cms-img")];
    if (typeof v === "string" && /^https:\/\/[^\s"'<>`]+$/.test(v) && img.getAttribute("src") !== v){ img.removeAttribute("srcset"); img.src = v; }
  });
}
(function(){
  if (typeof ALT_API === "undefined" || !ALT_API.configured()) return;
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(SITE_CONTENT_CACHE_KEY) || "null"); } catch (e) { cached = null; }
  const run = map => { applySiteContent(map); };
  const start = () => {
    if (cached) run(cached);
    ALT_API.get("/api/site-content").then(res => {
      if (!res.ok || !res.data.content) return;
      const fresh = res.data.content;
      if (JSON.stringify(fresh) !== JSON.stringify(cached)){
        try { localStorage.setItem(SITE_CONTENT_CACHE_KEY, JSON.stringify(fresh)); } catch (e) { /* storage full */ }
        run(fresh);
        // a key that was removed in admin: put the page's own text back on next load (cache already updated)
        if (cached) Object.keys(cached).forEach(k => { if (!(k in fresh)) location.reload(); });
      }
    }).catch(() => {});
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
