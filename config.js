/* Single place for the backend address. Pages call `ALT_API` — never hard-code a URL.
   Local dev: the Express server in /server on port 4000.
   Production: set API_BASE_URL below to the deployed API (it must share a registrable
   domain with the site, e.g. site on shop.example.com and API on api.example.com,
   because the admin cookie is SameSite=Strict). */
const API_BASE_URL = (location.hostname === "localhost" || location.hostname === "127.0.0.1")
  ? "http://localhost:4000"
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
