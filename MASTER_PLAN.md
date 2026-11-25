# MASTER PLAN — finish everything in one session (Claude = leader, Codex = backend)

Status today: see `HANDOFF.md`. Both sides work at the same time on separate files, then cross-review, then final QA.
Branches: Codex works from `claude/frontend` HEAD (it contains all merged work). Claude stays on `claude/frontend`.
Ownership: Codex edits only `server/**`. Claude edits everything else. Notes only in `HANDOFF.md`.

## Definition of done (both must be true)
1. Every item below is ticked and cross-reviewed (review log in `HANDOFF.md` has no OPEN High/Medium).
2. `GO_LIVE.md` launch test passes against the local API: order from "phone A" visible in admin; message visible; status change visible to the customer; stock-1 product can't be oversold; `redirect=javascript:` blocked; admin lockout works.
3. `npm audit --omit=dev` = 0, `node --test server/test-api.js` all green.

---
## TRACK CODEX (server/** only) — do in this order, one commit per task, tests with each
**C1 / R15 Product data.** Extend `products`: `brand`, `img` (https URL only), `gallery[]` (https URLs), `desc`, `tags[]`, `badge|null`, `specs{}`; seed ALL 40 products by *generating* from `products-data.js` (read the file with `vm`, don't retype). `GET /api/products` returns exactly `{id,name,brand,price,salePrice,stock,colors,sizes,tags,badge,desc,img,gallery,specs,rating,reviews}` (BDT numbers; enabled only). Admin `POST/PATCH /api/admin/products` accept the same editable fields with strict validation (lengths, https-only URLs, array caps). `rating`/`reviews` come from approved reviews (C2), seeded from the static file until a product has real reviews.
**C2 / R16 Reviews.** `POST /api/me/reviews {productId,rating 1-5,text,photos?[≤3 https URLs]}` (customer must have a *delivered* order containing the product; one review per customer per product; starts `pending`). Public `GET /api/products/:id/reviews` → `{reviews:[{id,author(first name + initial),rating,text,photos,at,helpful,pinned,reply}], summary:{average,count}}` (approved only). `POST /api/reviews/:id/helpful` (signed-in: one vote per customer; anonymous: one per IP-hash per day, rate limited). Admin: `GET /api/admin/reviews?status=`, `PATCH /api/admin/reviews/:id {status:'approved'|'rejected', pinned?, reply?}`. Update `rating`/`reviews` in `/api/products` from approved reviews.
**C3 / R17 Customer data.** `GET/POST/PATCH/DELETE /api/me/addresses` (max 10, one default, fields: label,name,phone,division,district,upazila,area,street,apartment,postal). `GET /api/me/tickets` (tickets from the contact form linked to the signed-in customer by id when the cookie is present) and `POST /api/contact` links `customer_id` when signed in. Custom requests: `POST /api/custom-requests {name,email,phone,productName,description,referenceUrl?,budget?,urgency}` (public or signed in, rate limited), `GET /api/me/custom-requests`, admin `GET /api/admin/custom-requests`, `PATCH /api/admin/custom-requests/:id {status:'under-review'|'quoted'|'accepted'|'declined'|'completed', quotation?:{amount,notes}}`; customer `POST /api/me/custom-requests/:id/respond {accept:boolean}` when quoted.
**C4 / R18 Deploy files.** `server/Dockerfile` (Node 24, non-root, `HEALTHCHECK` on `/api/health`), `render.yaml` (web service + persistent disk for `DATABASE_PATH`, env var names only), `.dockerignore`, README deploy section.
**C5 Hardening pass (your own review of the whole server):** every route has validation + try/catch; no PII in logs; rate limits on every public POST; check every SQL for injection (all parameterised?); cookies flags; CORS only `SITE_BASE_URL`; run through `AUDIT_NOTES.md` items C4/C5/H5/H6 and confirm each is closed with a test.
**C6 Tests** for C1–C5, `npm audit --omit=dev` = 0, `git diff --check`. Fill **CODEX OUTPUT 5** in `HANDOFF.md` with: commit ids, bundle path if you can't push, every API shape that differs from this plan.

## TRACK CLAUDE (everything outside server/)
**A. Independent now (no Codex needed):**
 A1 SEO + hygiene: description/OG/canonical per page, `noindex` on account/dashboard/checkout/admin/cms, `404.html`, `sitemap.xml`, `robots.txt`.
 A2 Storage safety: global quota-safe `localStorage.setItem` (no hard crash, visible notice), avatar/photo size limits.
 A3 CSP in `_headers` (blocks foreign scripts/framing/forms) compatible with inline scripts.
 A4 Full QA sweep of every page (desktop + mobile width) in local mode and server mode; fix what breaks.
**B. After Codex ships (wire to the contracts above; I code them now against the contract and verify when merged):**
 B1 C1 → storefront already overlays; add admin product form fields (image URL, description, tags, badge) in `admin-live.js`.
 B2 C2 → product page reviews list/form/helpful from API; admin Reviews view; star summary from API.
 B3 C3 → dashboard Addresses, Support tickets, Custom requests (request-product.html + dashboard + admin view) from API; checkout address picker from saved addresses.
 B4 Mail/email wording, `GO_LIVE.md` refresh, review Codex diffs (checklist in `TEAM_PLAN.md`), merge, final launch test.

## Owner-only (cannot be coded)
Domain, hosting, mail provider, strong admin password, SSLCommerz live account (optional), real product photos/prices/stock, final read of Terms/Privacy text for your business.

## Order of work
Codex C1→C6 and Claude A1→A4 start together. When Codex reports, Claude does B1→B4 and the cross-review; when Claude finishes A/B, Codex reviews Claude's diff (`git diff main..claude/frontend -- . ':!server'`) and writes findings in the review log. Anything unfinished is written in `HANDOFF.md` as "NOT DONE + why" — nothing is silently dropped.
