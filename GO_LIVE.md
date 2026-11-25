# GO LIVE — checklist (do this the day you start the business)

The code is built so that going live is **configuration only**. Nothing here needs code changes.
Status of the code: see `HANDOFF.md`. Findings behind this list: `AUDIT_NOTES.md`.

## 0. Before you start
- [ ] `HANDOFF.md`: every Codex round is ticked and cross-reviewed, no OPEN High items in the review log.
- [ ] Real products, prices, stock and contact details are in (server catalog `server/products.json` until the admin product API exists).

## 1. Domain (one domain for both site and API — required)
The admin cookie is `SameSite=Strict`, so the site and API must share one registrable domain:
- Site: `https://yourshop.com` (or `shop.yourshop.com`)
- API:  `https://api.yourshop.com`
Do NOT use `netlify.app` + `onrender.com` together — admin login would silently fail.

## 2. Host the API (`server/`)
Needs **Node 24.7+** (Argon2 in `node:crypto`). Render / Railway / VPS all work.
Environment variables:
| Name | Value |
|---|---|
| `SITE_BASE_URL` | `https://yourshop.com` |
| `SERVER_BASE_URL` | `https://api.yourshop.com` |
| `ADMIN_EMAIL` | owner email |
| `ADMIN_PASSWORD_HASH` | generate with the PowerShell snippet in `server/README.md` (password 16+ chars, unique, not used anywhere else) |
| `SESSION_SECRET` | 64 hex chars: `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` |
| `DATABASE_PATH` | a path on a **persistent disk** (not the app folder if the host wipes it) |
| `TRUST_PROXY` | `1` (behind Render/Railway proxy) |
| `SSLCOMMERZ_STORE_ID` / `SSLCOMMERZ_STORE_PASSWD` / `SSLCOMMERZ_IS_LIVE` | only when you enable online payment (start with COD only) |
Back up the SQLite file regularly (`node server/backup.js <folder>`). Deploy files: `server/Dockerfile` and `server/render.yaml` (use it as the Blueprint path on Render; it mounts a persistent disk for the database).

## 3. Point the site at the API (one line)
Edit `config.js`: set the production URL in `API_BASE_URL` (`"https://api.yourshop.com"`).
Then deploy the static site (Netlify, from the repo as today). `_headers` is already included.

## 3b. Search engines (needs the domain)
- Add a `sitemap.xml` listing your public pages (Home, store, collections, about, contact, request-product, privacy, terms) with the real domain, and put `Sitemap: https://YOURDOMAIN/sitemap.xml` in `robots.txt`.
- `404.html` is already served automatically by Netlify for unknown URLs.

## 4. Admin
- Sign in at `/admin.html` with `ADMIN_EMAIL` + the password you hashed. Live Orders and Messages are the real data.
- Everything customers see is editable there: **Edit Website** (text + photos of every page), **Collections** (order, photos, which products), **Products** (photos, price, stock). Photos you upload are stored in the same SQLite database as orders, so the persistent disk + `server/backup.js` cover them too. Without the server the same screens only change the copy in your own browser (good for trying things out).
- The old browser-only owner password in `admin-auth.js` is ignored once `API_BASE_URL` is set; you can also blank `ADMIN_OWNER_HASH` there.

## 5. Online payment (optional, later)
COD works without anything. For cards/bKash/Nagad/Rocket: SSLCommerz live merchant account (business documents, fees apply), put the keys in the API env, set `SSLCOMMERZ_IS_LIVE=true`. Test with **sandbox first**.

## 6. Launch test (must all pass — about 15 minutes)
1. Phone A: place a COD order → it appears in `/admin.html` Live Orders on your computer.
2. Phone A: send a contact message → it appears under Messages.
3. Admin: confirm → pack → ship the order → customer's dashboard (Orders) shows the new status.
4. Order a product with stock 1 twice (two phones) → second one is refused.
5. Try `account.html?redirect=javascript:alert(1)` → must just open the dashboard.
6. Wrong admin password 5× → locked out for 15 min.
7. (If online payment is on) sandbox payment → order becomes Paid once; reload the return URL → no second order.
8. Check `https://yourshop.com` headers on securityheaders.com.
9. Run `npm audit --omit=dev` in `server/`.

## 7. Fraud shield (fake orders)
- Every order now remembers the visitor's IP address, and **Orders → Fraud shield** scores each order (same IP many times, one phone with many names, made-up names, throw-away emails, filler addresses, earlier cancelled orders) and lets the owner block an IP, phone number or email.
- Needs `TRUST_PROXY=1` on the API when it sits behind Render/Railway/Nginx — otherwise every visitor looks like the proxy's IP and the IP checks are useless.
- A blocked sender gets a polite refusal at checkout (the server decides, not the browser). Mobile networks can share one IP between many people: block an IP only when it is clearly one person.
