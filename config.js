/* Single place for the backend address. Pages call `ALT_API` — never hard-code a URL.
   Local dev: the Express server in /server on port 4000.
   Production: set API_BASE_URL below to the deployed API (it must share a registrable
   domain with the site, e.g. site on shop.example.com and API on api.example.com,
   because the admin cookie is SameSite=Strict). */
const API_BASE_URL = (location.hostname === "localhost" || location.hostname === "127.0.0.1")
  ? "http://localhost:4000"
  : (location.port === "5500" && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname))
    ? "http://" + location.hostname + ":4000"   // phone on the same Wi-Fi testing the local PC
    : "";   // TODO(owner): e.g. "https://api.example.com" once the server is deployed

const ALT_API = {
  base: API_BASE_URL,
  configured(){ return !!API_BASE_URL; },
  async post(path, body){
    const res = await fetch(API_BASE_URL + path, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON error body */ }
    return { ok: res.ok && !!(data && data.ok), status: res.status, data: data || {} };
  },
  async get(path){
    const res = await fetch(API_BASE_URL + path, { credentials: "include" });
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON error body */ }
    return { ok: res.ok && !!(data && data.ok), status: res.status, data: data || {} };
  },
};

/* ---------------- returns switch ----------------
   The owner turns returns on in Admin > Settings. Until then (and whenever the setting can't be read)
   every return option on the website is hidden. The last known value is cached so pages don't flicker. */
(function(){
  const KEY = "alt_returns_on";
  const root = document.documentElement;
  const read = () => { try { return localStorage.getItem(KEY) === "1"; } catch (e) { return false; } };
  const apply = on => root.classList.toggle("alt-returns-off", !on);
  apply(read());
  const style = document.createElement("style");
  style.textContent = "html.alt-returns-off .side-link[data-view=\"returns\"], html.alt-returns-off .dash-view[data-view=\"returns\"], html.alt-returns-off [data-action=\"return\"], html.alt-returns-off [data-return], html.alt-returns-off .alt-returns-only{ display:none !important; }";
  (document.head || root).appendChild(style);
  if (!ALT_API.configured()) return;
  fetch(API_BASE_URL + "/api/checkout/settings").then(r => r.json()).then(d => {
    const on = !!(d && d.ok && d.settings && d.settings.returnsEnabled === true);
    try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) { /* ignore */ }
    apply(on);
  }).catch(() => { /* keep the last known value */ });
})();

/* ---------------- storage safety ----------------
   localStorage is small (~5 MB per site). When it is full, a plain setItem() throws and can break a
   page half-way. This keeps pages alive and tells the visitor, instead of failing silently. */
(function(){
  try {
    const original = Storage.prototype.setItem;
    let shown = false;
    function notice(){
      if (shown) return;
      shown = true;
      const show = () => {
        const bar = document.createElement("div");
        bar.setAttribute("role", "alert");
        bar.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;padding:12px 16px;border-radius:12px;background:#0a0a0a;color:#fff;font:13px/1.4 Inter,system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.3);";
        bar.textContent = "Your browser's storage for this site is full, so some changes couldn't be saved. Clearing this site's data in your browser settings will fix it.";
        bar.addEventListener("click", () => bar.remove());
        document.body.appendChild(bar);
      };
      if (document.body) show(); else document.addEventListener("DOMContentLoaded", show);
    }
    Storage.prototype.setItem = function(key, value){
      try { return original.call(this, key, value); }
      catch (e) {
        if (e && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22 || e.code === 1014)){ notice(); return; }
        throw e;
      }
    };
  } catch (e) { /* storage unavailable — nothing to wrap */ }
})();
