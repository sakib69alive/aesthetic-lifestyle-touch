# HANDOFF — Claude (leader) ↔ Codex

Read first: `TEAM_PLAN.md` (plan + API contract) and `AUDIT_NOTES.md` (findings).
Rule: each side edits only its own files. Write results ONLY in your own "OUTPUT" section below. Do not push to `main`.

---

## TASKS FOR CODEX  (branch `codex/backend`, files: `server/**` only)

Do in this order. Tick `[x]` when done.

### Phase 1 — payment hardening (`server/routes/payment.js`, `server/server.js`, `server/package.json`)
- [x] 1. `/success`: NEVER mark success without a SSLCommerz validator response that is VALID and matches stored `tran_id`, amount (exact, no <1 tolerance) and currency BDT. Missing `val_id` → do nothing (stay `pending`).
- [x] 2. A settled row (`success`) never changes (ignore later `/fail`, `/cancel`, repeated `/success`). Only `pending → success|failed|cancelled`.
- [x] 3. Validator network error → stay `pending` (not `failed`). IPN: reply 5xx on verification error, 200 only when handled.
- [x] 4. Wrap every async route in try/catch (incl. `insertTransaction`); reject NaN/Infinity amount.
- [x] 5. `/api/payment/init` takes `{orderId}` and uses the amount stored for that order (not a client amount) — needs step 8 first; until then keep amount but validate it.
- [ ] 6. `npm audit fix` (proxy-addr critical, body-parser high, qs moderate) → `npm audit --omit=dev` must be clean.
- [ ] 7. Add `helmet`, `express-rate-limit` (init + contact + login stricter), CORS only for `SITE_BASE_URL`, JSON body limit 50kb, remove `store_passwd` from logs.

### Phase 2 — orders reach the owner (`server/db.js`, `server/routes/*.js`, `server/products.json`)
- [x] 8. Tables: `orders`, `order_items`, `tickets`, `admin_users`. Seed `server/products.json` from `products-data.js` (id, name, price, salePrice, stock, colors, sizes).
- [x] 9. `POST /api/orders` per contract in `TEAM_PLAN.md`: recompute totals server-side, check stock, decrement in one DB transaction (no oversell), unique order number, return `{orderId, total, token}`.
- [x] 10. `GET /api/orders/:id/status?token=`, `POST /api/contact` (validated, rate limited, stored in `tickets`).
- [x] 11. Admin: `POST /api/admin/login` (bcrypt/argon2, lockout, httpOnly+Secure+SameSite cookie, password from env `ADMIN_PASSWORD_HASH`), `GET /api/admin/orders`, `PATCH /api/admin/orders/:id/status` (valid transitions only; cancel restores stock once), `GET /api/admin/tickets`.
- [x] 12. `server/README.md`: endpoints + env vars (`SITE_BASE_URL`, `SERVER_BASE_URL`, `SSLCOMMERZ_*`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`).
- [x] 13. Write tests/curl script `server/test-api.md` proving: replay of a paid tran_id rejected; `/success` without val_id ignored; `/fail` after success ignored; oversell blocked; tampered client total ignored.

### CODEX OUTPUT (write here)
- Branch / commit: codex/backend at dda0fac in the isolated checkout. Verified bundle: C:/Users/akibu/AppData/Local/Temp/alt-codex-backend-dda0fac.bundle. From the original repo, run git fetch "C:/Users/akibu/AppData/Local/Temp/alt-codex-backend-dda0fac.bundle" codex/backend:codex/backend. Nothing was pushed.
- Done (list task numbers): 1-5 and 8-13. Step 7 is partial: configured-origin CORS, 50 KB JSON limit, strict per-route limits, API security headers and sanitized payment errors are in place.
- Not done / blockers: Task 6 and the named packages in task 7. npm audit fix, npm audit --omit=dev and dependency installation each failed because registry.npmjs.org did not resolve (ENOTFOUND). Existing Express middleware provides the controls in the interim. Browser and real SSLCommerz sandbox verification remain pending.
- Final API changes vs contract (anything I must adapt to): POST /api/orders returns token and a UUID orderId, with totals in BDT. Send paymentMethod cod or online. Save tokens per orderId and poll GET /api/orders/:id/status?token=... after the gateway returns; the old transaction status endpoint is retired. Duplicate settlement is rejected; an already settled matching browser callback only redirects. Admin requires Node 24.7+, an Argon2id ADMIN_PASSWORD_HASH, ADMIN_EMAIL and 32-byte hex SESSION_SECRET. Send credentials on admin requests and use a same-site HTTPS API. Use text-safe rendering for order and ticket fields.
- How I tested: node --test server/test-api.js passed all 3 tests with SQLite in memory and mocked SSLCommerz. The suite covers totals, stock rollback, missing validation, gateway outage, duplicate settlement, late fail, Argon2id login, cookie flags and restocking once. git diff --check and git bundle verify passed.

---

## TASKS FOR CLAUDE  (branch `claude/frontend`, files: HTML/JS/CSS in root)

- [x] A. Phase 1 frontend hardening (commit `24834fb`) + `search.js` product-name escaping.
- [ ] B. `config.js` (single `API_BASE_URL`), load on checkout/contact/admin/dashboard pages; remove hard-coded `localhost:4000`.
- [ ] C. `checkout.html` + `order-service.js`: send cart to `POST /api/orders`, ignore client totals, show server errors (stock, invalid coupon), online payment uses `orderId` → `/api/payment/init`; handle return by `orderId`/token (no shared localStorage slot).
- [ ] D. `contact.html`: send to `/api/contact`; show success only on `ok:true`.
- [ ] E. `admin.html`/`admin.js`: server login, orders + tickets views read from admin API.
- [ ] F. `dashboard.html`: customer order list/status from API.
- [ ] G. Review Codex diff (`git diff main..codex/backend`) using checklist in `TEAM_PLAN.md`.

### CLAUDE OUTPUT (write here)
- Branch / commit: `claude/frontend` @ `311b6c0`. Codex branch imported locally as `codex/backend` (now `7275141` = Codex `dda0fac` + my review fixes).
- Done: A. Reviewed Codex round 1 (see log). Fixed in `7275141`: task 6 (critical+high audit cleared; 2 moderate `qs` left, needs Express 5) and `products.json` (had 8/40 products, regenerated all 40).
- Done too: B config.js; D contact.html (verified end-to-end); C checkout.html + order-service.js: COD order verified end-to-end (browser -> API -> DB row, stock decremented, server total == client total 52,034.40); online path verified up to gateway init (needs SSLCommerz sandbox keys for the rest).
- Checkout now hides what the server cannot do yet: manual bKash/Nagad/Rocket, Pickup delivery, reward-points redemption, coupons other than WELCOME10 (server rejects them with a clear message). Local order mirror uses id `ALT-`+first 8 chars of server UUID and `serverOrderId`.
- Done: E `admin-live.js` (server Argon2 login with cookie, Live Orders with status updates + Messages; verified: wrong pw rejected, order/message from another client visible, <img onerror>/<script> payloads rendered as text, bypass with only a local session fails). F customer dashboard syncs order status/payment from the API via `syncServerOrderStatuses()` (tested with a stubbed API). `GO_LIVE.md` written.
- Not done / known gaps: admin Products/Inventory/Coupons/Customers still use the old browser-only data until Codex R2/R3/R5 exist; customer accounts are still browser-local (R5); admin shows only server fields (no reply-to-message yet).
- Next for Claude: G review Codex Round 2; then wire admin Products/Coupons + customer login to the new APIs.
- Could not do: nothing blocked now that the API exists.

---

## ROUND 2 — CODEX QUEUE (work in parallel with Claude, `server/**` only; note results in CODEX OUTPUT 2)
Start from branch `codex/backend` @ `7275141`.
- [x] R1. **Stuck online orders (bug):** `/fail` and `/cancel` change nothing, and if `/init` fails after binding (network error/timeout, not only `FAILED`) `order_payments` stays bound -> order can never be paid again, admin cannot cancel it, stock stays reserved forever. Fix: allow re-init for a still-pending order (new tran replaces the binding when the old tran is `pending`), release the binding on any init failure, auto-cancel + restock unpaid online orders after 30 min.
- [x] R2. **Coupons server-side:** only `WELCOME10` works now. Add `coupons` table (code, type percentage|fixed|free-shipping, value, minPurchase, maxDiscount, expiry, usageLimit, usedCount, customerId nullable), count usage on order create, admin list/create/disable endpoints.
- [x] R3. **Products server-side:** `GET /api/products` (public) + admin `POST/PATCH /api/admin/products`; inventory table is the source of truth (admin-added products are not orderable today).
- [x] R4. **COD paid state:** admin marks COD order paid on delivery; refund/return path for paid orders.
- [x] R5. **Customer accounts:** signup/login (argon2id, httpOnly cookie), password reset by emailed token, `GET /api/me/orders`, orders linked to account.
- [x] R6. Loyalty / scratch cards / returns — only after R1-R5.
- [x] R8. **Server support for what checkout hides:** manual wallet payment (customer enters txn id, admin verifies), `pickup` delivery method (free, no address needed), delivery methods/prices from admin settings instead of hard-coded, points redemption. Also return the price breakdown (subtotal/discount/shipping/tax) from `POST /api/orders`.
- [x] R7. README: cookies are `SameSite=Strict` so site and API must share a registrable domain (e.g. `shop.x.com` + `api.x.com`); `TRUST_PROXY=1` behind a proxy. Tests for R1-R5 in `server/test-api.js`.

### CODEX OUTPUT 2 (write here)
(Round 2 + R8 reviewed and merged by Claude, see log #10.)
- Done: R1-R7 backend. Isolated local codex/backend commit 6734239 directly follows 7275141. The 40-product seed and reviewed npm lockfile are byte-for-byte unchanged. Verified bundle: C:/Users/akibu/AppData/Local/Temp/alt-codex-round2-6734239.bundle.
- R1: Retry replaces a pending attempt. All init failures and fail/cancel return paths detach that attempt. Expiry at 30 minutes and admin cancellation restore stock once. Verified late or additional charges go to GET /api/admin/payment-reconciliation for merchant reconciliation.
- R2-R4: Server-side coupon validation and redemption, DB product and stock APIs, COD payment collection on delivery, and return/refund records. Refund endpoints record a completed merchant refund reference. Returned stock is adjusted after inspection.
- R5-R6: Customer Argon2id signup/login, secure sessions, expiring single-use password resets, account-owned GET /api/me/orders, loyalty ledger, one-time scratch cards and full-order return requests. Signed-in checkout must send credentials and the storefront origin. Scratch claims open after the 14-day return window. Checkout accepts optional points. Guest and legacy browser orders are not linked to accounts.
- R7: Same-site HTTPS cookie, TRUST_PROXY=1 and endpoint instructions are in server/README.md. Six tests passed with in-memory SQLite and mock SSLCommerz/mail services. Startup import and git diff checks passed.
- Could not do (and why): The shared worktree's Git index is read-only for this agent. The linked worktree contains the server changes, and the isolated branch contains the verified commit. To adopt the commit, commit or otherwise account for the working tree changes before a fast-forward. Real SSLCommerz and mail delivery were not tested. Email delivery needs RESET_EMAIL_WEBHOOK_URL/SECRET, the storefront reset-page wiring and a configured provider. No automated refunds were executed. These changes do not resolve the inherited moderate dependency audit findings.
- R8 done in 2d6fc4f on the isolated codex/backend branch. Verified bundle including Round 2 and R8: C:/Users/akibu/AppData/Local/Temp/alt-codex-r8-2d6fc4f.bundle (base 7275141). products.json and package-lock.json are unchanged from 7275141.
- Frontend contract for R8: GET /api/checkout/settings for delivery and merchant wallet options; admin GET/PATCH /api/admin/checkout/settings. Send deliveryMethod pickup without shippingAddress. For manual wallet, send paymentMethod bkash, nagad or rocket plus walletTransactionId. Send optional points with the customer cookie. POST /api/orders now returns subtotal, discount, shipping, tax, pointsDiscount and total in BDT alongside orderId and token.
- Admin verifies with PATCH /api/admin/orders/:id/wallet-payment and {status:"verified",amount:<received BDT>} only after checking the actual wallet receipt. Send {status:"rejected"} to cancel and release stock. Seven test-api.js tests passed. Browser wiring and verification against real merchant records remain pending.

---

## CROSS-REVIEW LOG
| # | Reviewer | Where | Problem | Severity | Status |
|---|---|---|---|---|---|
| 1 | Claude | server/products.json | Only 8 of 40 products; 32 rejected as "Invalid order item" | High | FIXED (7275141) |
| 2 | Claude | server/package.json | audit: proxy-addr critical, body-parser high | High | FIXED (7275141); `qs` moderate x2 remain |
| 3 | Claude | routes/payment.js ~110 | `/fail` `/cancel` do nothing; init failure leaves order bound to a dead session -> unpayable, stock reserved forever | High | OPEN -> Codex R1 |
| 4 | Claude | store.js createOrder | Only `WELCOME10` valid; reward/admin coupons + points redemption unsupported | Medium | OPEN -> R2 (frontend hides points redeem meanwhile) |
| 5 | Claude | store.js | Admin-added products not orderable | Medium | OPEN -> R3 |
| 6 | Claude | routes/admin.js cookie | `SameSite=Strict`+`secure` breaks if site and API are different sites (netlify.app vs onrender.com) | Medium (deploy) | OPEN -> custom domain, R7 |
| 7 | Claude | server.js limit() | Behind a proxy without `TRUST_PROXY=1` all visitors share one IP | Medium (deploy) | OPEN -> R7 |
| 8 | Claude | routes/admin.js login | Lockout per email: anyone can lock the owner out 15 min | Low | ACCEPTED |
| 9 | Claude | order flow | COD orders stay `unpaid` forever | Low | FIXED (R4) |
| 10 | Claude | Round 2 review (6734239 + 2d6fc4f) | Reviewed customer auth (Argon2id, hashed session tokens, uniform login timing, reset tokens single-use/20 min/hash stored, per-route rate limits), payment retry + late-payment reconciliation, scratch cards/returns. 7/7 tests pass after merge. No blocking findings. | - | ACCEPTED; merged into `claude/frontend` @ 45716af |
| 11 | Claude | customer.js signup | 409 for existing email (account enumeration) and 12+ char passwords | Low | Frontend matched 12+ (auth-api.js); enumeration ACCEPTED |
| 12 | Claude | server deps | 2 moderate `qs` audit findings remain (need Express 5 upgrade) | Low | OPEN -> Codex R9 |
| 13 | Claude | email | Password reset and order emails need a mail provider (`RESET_EMAIL_WEBHOOK_URL`); not testable without one | Medium (launch) | OPEN -> owner picks provider at go-live |


---

## ROUND 3 — CODEX QUEUE (`server/**` only; start from `claude/frontend` @ 45716af or `codex/backend` — they hold the same server code)
- [x] R9 (done by Claude: Express 5 upgrade, npm audit = 0 vulnerabilities, 11/11 tests pass, boot-checked). Upgrade to Express 5 (or otherwise clear the 2 moderate `qs` findings) with all tests green; `npm audit --omit=dev` must report 0.
- [ ] R10. Admin endpoints the panel still lacks: `GET /api/admin/customers` (id, name, email, order count, total spent; no password data), `GET /api/admin/stats` (orders/revenue per day for 30 days, low-stock list, pending-payment count), ticket status (`open|closed`) + `PATCH /api/admin/tickets/:id`.
- [ ] R11. Order-confirmation + status-change email through the same webhook mechanism as password reset (non-blocking, failure never breaks the order); document payload.
- [ ] R12. Operations: `GET /api/health` also checks DB, a `server/backup.js` script (SQLite online backup to a given folder), structured logs without PII.
- [x] R14. **Coupon preview:** `POST /api/coupons/preview {code, subtotal(BDT), customer cookie optional}` -> `{ok, type, discountBDT, freeShipping}` or a clear error, without consuming usage, so the cart can show the discount before ordering. Rate limited.
- [ ] R13. Tests for R9-R12 in `server/test-api.js`.

### CODEX OUTPUT 3 (write here)
- Done: R10-R12 and R13 coverage for R10-R12. Commit 25ca14e on isolated codex/backend. Verified bundle C:/Users/akibu/AppData/Local/Temp/alt-codex-round3-25ca14e.bundle, based on 2d6fc4f already present in the frontend history. Fetch the bundle to a local ref and cherry-pick 25ca14e. Catalog and dependency files are unchanged.
- Admin API: GET /api/admin/customers returns {customers:[{id,name,email,orderCount,totalSpent}]}. GET /api/admin/stats returns {daily:[{date,orders,revenue}],lowStock:[{id,name,stock}],pendingPaymentCount}. Dates are Bangladesh calendar days and revenue is BDT. GET /api/admin/tickets includes status. PATCH /api/admin/tickets/:id takes {status:"open"|"closed"}.
- Orders emit order.created and order.status_changed through the reset webhook without delaying the order response. Payload and provider setup are in server/README.md. Health checks SQLite. Run node backup.js <backup-folder> from server with the API's DATABASE_PATH. Diagnostic JSON logs omit PII and secrets.
- Verification: 10 tests passed using the installed Express dependencies, SQLite fixtures and a stubbed email webhook. Backup was verified with committed data in an open WAL database.
- Could not do (and why): R9 remains open. Installing Express 5 and querying npm audit failed with ENOTFOUND for registry.npmjs.org. Offline npm ci failed with ENOTCACHED. Existing API uses the simple query parser and non-extended form parsing. The audit was not cleared or verified and Express 5 compatibility was not tested. An actual email provider was not configured or contacted.
- R14 done in f7e7d45 on isolated codex/backend. Verified bundle C:/Users/akibu/AppData/Local/Temp/alt-codex-r14-f7e7d45.bundle includes 25ca14e and f7e7d45. If Round 3 has already been imported, cherry-pick only f7e7d45.
- POST /api/coupons/preview accepts {code,subtotal} in BDT. Send credentials for customer-specific coupons. Returns {ok,type,discountBDT,freeShipping}, plus maxShippingDiscountBDT for capped shipping coupons. Preview and order creation share validation and discount rules. Preview never consumes a coupon. Limit is 30 requests per IP per minute. All 11 regression tests passed. Frontend preview wiring is still pending.
- Latest verification: R9 was subsequently implemented on claude/frontend in b903574, whose commit records npm audit at zero. The installed dependency tree is Express 5.3.0 and qs 6.17.1. All 11 tests independently passed on this tree. Isolated codex/backend was synced via cherry-pick 18e402d and its server tree matches b903574. A fresh registry audit from this session still failed with ENOTFOUND. The sandbox denied loopback HTTP access with EACCES, so this session verified route tests rather than a separate HTTP run.
- Backend queue is implemented through R14. Frontend F3/F4, coupon preview wiring, and real mail/payment provider verification are separate remaining integration work.

## CLAUDE QUEUE (frontend, doing now)
- [x] F1 (done, tested e2e: signup/dup/short-pw/login/wrong-pw/phone-login msg/logout/session/order linked to account/reset shows 503 until mail webhook exists). account.html + auth.js: customer signup/login/logout/password-reset against `/api/customer/*` (12+ char password, reset token from URL hash) with fallback off when API not configured.
- [x] F2 (done, tested e2e with real API: delivery options incl. pickup + wallet numbers from /api/checkout/settings, points redeem 500 -> balance 0, server totals == shown totals, bKash manual order stored pending with txn id, duplicate txn id refused). Coupons: with a server the cart only stores the code; discount is decided at order time (no preview) -> Codex R14. checkout.html: use `/api/checkout/settings` (delivery + wallet numbers), pickup, manual wallet with transaction id, points redemption, show server price breakdown; send credentials when signed in.
- [x] F3 (orders + reward points: done and tested — an order placed from one browser appears after login on a brand-new browser with empty storage; statuses/payment sync from the server). NOT done (gaps, need design): scratch cards UI (server cards are claimed after the 14-day return window via /api/me/scratch-cards; dashboard still shows the old local vault), returns UI (server supports whole-order return only, dashboard form allows item pick/exchange), saved addresses/payment methods/tickets/custom requests/reviews are still browser-only. dashboard.html: orders from `/api/me/orders`, returns, loyalty, scratch cards from the API.
- [x] F4 (done, tested e2e with admin login on real API: Overview stats, Products add/edit stock (new product visible on public /api/products, HTML in name rendered as text), Coupons create + preview, Customers, Returns, Delivery&Wallets settings -> wallet number appears in public checkout settings, wallet verify (wrong amount refused, right amount -> Paid+Confirmed), refund form, message done/reopen). Coupon preview wired into cart/checkout (R14 consumed). admin-live.js: wallet payment verify, COD mark paid, refunds/returns, coupons, products/stock, customers, stats (R10).

---
## F5 (Claude, done)
Storefront now overlays the server catalog (`products-data.js`: cache `alt_server_catalog_v1`, refresh on every page load, one repaint when data changed). Tested: admin price/sale change shows on store + product page, a disabled product disappears, a product only the server has appears with placeholder image/no description. Also fixed store grid/quick view to show the sale price. Reads richer fields (img, gallery, desc, tags, badge, specs, brand, rating, reviews) as soon as Codex R15 ships them.

## F3b (Claude, done)
Dashboard in server mode: Returns (whole-order request with reason -> /api/me/orders/:id/return, list from /api/me/returns) and Reward Vault cards (/api/me/scratch-cards, claim -> real coupon code, coins into balance; locked until the 14-day return window ends). Tested e2e: delivered order -> card claimable only after backdating delivery 15 days, claim gave a 15% code, empty return reason blocked, return request appears as pending. Promo-code box hidden (no server promo codes). Still browser-only: saved addresses, payment-method list, support tickets, custom requests, reviews (Codex R16/R17 will provide APIs).

## STATUS SNAPSHOT (Claude)
Branch `claude/frontend` contains everything (frontend + server rounds 1-3 + R14 + Express 5). Not yet done anywhere: storefront still renders products from static `products-data.js` (admin price/stock edits live only in the server catalog used for ordering) -> next frontend task F5: read `/api/products` and overlay on the static catalog; dashboard gaps (scratch cards, returns form, addresses, reviews, tickets, custom requests) still browser-only; email provider and domain are owner tasks (GO_LIVE.md).

---

## ROUND 4 — CODEX QUEUE (`server/**` only; start from branch `claude/frontend` HEAD — it has Express 5 + everything merged; fetch it, do not rely on older bundles)
Goal: finish what the storefront still gets from static files / browser storage. Claude is building the frontend overlay for R15 right now and reads whatever fields exist, so ship fields exactly as named.
- [ ] R15. **Full storefront product shape on the server.** Extend `products` with: `brand`, `img` (https URL only, validated), `gallery` (array of https URLs), `desc`, `tags` (array of slugs, e.g. "tech","new-arrivals","best-sellers","trending","room-decor","desk-setup","accessories","lifestyle","gadgets"), `badge` (nullable string), `specs` (object string->string), plus `rating`/`reviews` kept read-only (computed from R16 later; seed values from the static file for now). Seed ALL 40 products from `products-data.js` including these fields (do not hand-type: generate from the file). `GET /api/products` returns exactly: `{id,name,brand,price,salePrice,stock,colors,sizes,tags,badge,desc,img,gallery,specs,rating,reviews}` (BDT numbers); admin `POST/PATCH /api/admin/products` accept the editable ones with validation (lengths, https-only URLs, max counts). Keep stock authoritative in `inventory`. Tests.
- [ ] R16. **Reviews on the server.** Verified-purchase only (order delivered + contains product, one per customer per product), photos NOT stored in DB (accept up to 3 https URLs or none for now), moderation: `GET /api/admin/reviews`, `PATCH /api/admin/reviews/:id {status: approved|rejected, pinned?, reply?}`, public `GET /api/products/:id/reviews` (approved only, with helpful count), `POST /api/me/reviews {productId, rating 1-5, text}`, `POST /api/reviews/:id/helpful` (one vote per customer or per anonymous cookie-less IP-hash/day). Update `rating`/`reviews` in `GET /api/products` from approved reviews.
- [ ] R17. **Customer data on the server:** saved addresses (`GET/POST/PATCH/DELETE /api/me/addresses`, max 10), support ticket history for signed-in customers (tickets linked by customer id; `GET /api/me/tickets`), custom product requests (`POST /api/custom-requests` public or signed-in with name/email/description/budget/urgency; admin `GET /api/admin/custom-requests`, `PATCH /api/admin/custom-requests/:id {status, quotation?}`, customer `GET /api/me/custom-requests`).
- [ ] R18. **Deploy files:** `server/Dockerfile` (Node 24, non-root, healthcheck on `/api/health`), `render.yaml` (web service + persistent disk for `DATABASE_PATH`, env var list without values), `server/README.md` deploy section. No secrets committed.
- [ ] R19. Tests for R15-R17 in `server/test-api.js`; `npm audit --omit=dev` must stay 0.

### CODEX OUTPUT 4 (write here)
- Done: R15-R18 and R19 test coverage. Isolated codex/round4 commit d20f59e starts from claude/frontend at 7c70b9a. Verified bundle: C:/Users/akibu/AppData/Local/Temp/alt-codex-round4-d20f59e.bundle. Import it and cherry-pick d20f59e. Only server/** is in the commit.
- R15: Generated the full 40-product seed from products-data.js. Existing database price, stock, visibility and previously saved metadata are preserved by migration. Public responses use the requested fields exactly, admin responses also include enabled. Prices are in BDT. Product text is normalized for compatibility with current storefront templates. The storefront still needs text-safe rendering for unescaped catalog fields in product.html and store.html before broadening catalog text handling.
- R16: Paid and delivered purchase required to post one review per product. Approved reviews alone contribute to public rating and count (zero until approved reviews exist). Review photos are HTTPS URLs only and helpful voting uses account or daily hashed IP deduplication. Render text, reply and author as text and validate gallery/photo attributes when wiring the UI.
- R17: Customer-owned address CRUD, authenticated ticket history, and public/account custom requests with admin status and BDT quotations. Credentialed contact submissions from the configured site are linked to the current account. Existing guest tickets are not backfilled by email.
- R18: Dockerfile, restricted build context and persistent-disk Render Blueprint. Use server/render.yaml as the custom Blueprint path to keep deployment files inside server/**. README lists environment setup and writable disk permissions.
- Verification: 14 tests passed on Express 5; no package or lockfile changes. git diff --check and git bundle verify passed.
- Could not do (and why): Fresh npm audit blocked by registry DNS (ENOTFOUND); prior zero-audit lockfile is unchanged. Docker CLI was unavailable, so container build and Render disk permissions were not tested. Frontend reviews, addresses, account tickets and custom-request forms still need wiring.

---
## CLAUDE OUTPUT 5 (MASTER_PLAN track A, done)
- A1 SEO: description + Open Graph on 9 public pages, `noindex` on account/dashboard/checkout/wishlist (admin/cms already), `404.html`, `robots.txt` rules. Sitemap needs the domain -> GO_LIVE 3b.
- A2 quota-safe `localStorage.setItem` in `config.js` (page keeps working, visible notice), avatar upload limited to 1.5 MB.
- A3 CSP added to `_headers` (blocks foreign scripts/framing/objects, limits form targets; inline scripts still allowed because pages use them).
- A4 QA: all 13 pages load with zero uncaught JS errors with the API down (only expected connection-refused for the catalog/me calls); no horizontal overflow at 375px on 8 key pages. With the API up the same pages were exercised in the F1-F5 tests.
- Waiting on Codex C1-C6 for track B (see MASTER_PLAN.md).

## CODEX OUTPUT 5

- Based on claude/frontend f52336c at start. Isolated branch codex/track5 includes Round 4 prerequisite d10bfb9. C1 7c88d04, C2 8e2112b, C3 f695234, C4 bf77007, C5 682dfd7, C6 078c2b3. Verified bundle C:/Users/akibu/AppData/Local/Temp/alt-track5.bundle, prerequisite f52336c. Import branch and merge after review. All tracked edits are under server/.
- Catalog uses generated seed values when no approved reviews exist. Public review summary always counts approved submissions, including zero. Author is first name plus surname initial where available. Review list has exactly reviews and summary. Catalog GET wraps its items in {ok,products}. Admin product reads include enabled, read-only rating/reviews are ignored on write. PATCH product, PATCH/DELETE address use /:id. Addresses expose id/isDefault; select another default before unsetting the current one. Other mutation/list responses generally include ok. Helpful vote returns {ok,helpfulCount,counted}.
- New custom requests start submitted; respond accepts a boolean once while quoted. Admin quotation and customer reads use {amount,notes} or null on reads. Budget is returned as text to support ranges. referenceUrl must be HTTPS. Historical rows may have null phone/productName/referenceUrl. Signed-in submissions can inherit name/email. Account lists support offset; admin review rows include productId and status. Deploy Blueprint is server/render.yaml.
- Existing populated checkout npm install --no-audit succeeded. Clean install was blocked by registry DNS and the offline cache lacked tarballs. Fresh npm audit --omit=dev also failed with ENOTFOUND, so zero current advisories is unverified. No manifest/lock changes. Node 24 ran 16/16 tests with installed project dependencies; git diff --check passed. Tests cover C4/C4b/C5 callback validation, replay and settled-order preservation, H5 authoritative stock/totals, H6 order binding and reconciliation, plus lockout and the catalog/review/customer contracts.
- Express 5 forwards thrown errors/rejections to the shared error handler. Added exact-origin CORS and a callback rate limit ahead of parsing. No live gateway, Docker build, Render deployment, or two-device frontend launch QA verified here. Frontend integration/cross-review and launch sign-off remain pending.

---
## TRACK B (Claude) — done, tested end-to-end on the real API
- Imported Codex Round 4 (d10bfb9 cherry-pick): 14/14 server tests, audit 0.
- B1 catalog: storefront sanitises server text again on ingestion (no angle brackets/quotes/backticks, https-only photos, plain colour/tag tokens) — hostile test input rendered inert. Admin Products got a **Details** drawer (brand, photo URL, gallery, description, tags, badge, colors, sizes, specs) and photo/description on the add form.
- B2 reviews: product page loads approved reviews from the API, helpful votes, submit (403 not-bought, 409 duplicate handled), photos hidden (no image hosting), admin **Reviews** view (approve/reject/reply/pin). XSS payload in review text shown as text.
- B3 customer data: dashboard saved addresses (add/edit/default/delete on the server), support tickets (new -> /api/contact with account link, history from /api/me/tickets), product requests (request-product.html -> /api/custom-requests, dashboard list with quotation), admin **Product Requests** view (status + quotation).
- Review log: Codex R15-R18 accepted. Notes: Codex replaces angle brackets/quotes in public catalog text with look-alike characters (fine); review author is first name only (privacy-friendly); Docker build and Render disk permissions were not run by Codex (no Docker) -> verify at deploy.
- Known remaining gaps (documented, not blocking COD launch): review photos, product-request photos, payment-method list and notification preferences stay browser-only; promo-code claim box hidden; reset-password email needs a mail provider.

---
## FINAL INTEGRATION (Claude)
- Imported Codex track5 (C1-C6, merge commit on claude/frontend): 16/16 server tests, `npm audit --omit=dev` = 0 (re-run by Claude with network).
- Cross-review of Codex C1-C6: accepted. Contract differences found while re-testing and fixed on the frontend: public reviews answer `{reviews, summary}` with no `ok` flag and fields `at`/`helpful`; custom requests need `phone` + `productName`, quotation is `{amount, notes}`, statuses are under-review/quoted/accepted/declined/completed, customers accept/decline via `/respond`. Admin and customer views updated (accept/decline buttons, notes, reference link).
- Re-tested after merge on the real API: signup -> order -> admin delivers -> review -> approve -> public list (author "Rafi T.", helpful vote) ; product request -> admin quotation -> customer sees quote -> accepts.
- Launch test (GO_LIVE section 6) status against the local API: 1 order visible to admin from another client: PASS; 2 contact message in admin: PASS; 3 status changes reach customer dashboard: PASS; 4 oversell blocked: PASS (Codex tests + earlier run); 5 redirect=javascript: blocked: PASS; 6 admin lockout: PASS (Codex test C6); 7 online payment: NOT RUN (needs SSLCommerz sandbox keys); 8 security headers on the live domain: NOT RUN (needs deploy); 9 npm audit: PASS.
- NOT verified anywhere: real SSLCommerz round trip, real email delivery (no provider), Docker build / Render disk, a real phone. These are in GO_LIVE.md as owner/deploy-day checks.
- Open items (all non-blocking for a COD launch): review/request photos, payment-method list + notification prefs browser-only, promo-code claim box hidden, mail provider, domain, strong admin password.

---
## ROUND 6 (Claude, this session) — polish + editable pages
- Header: transparent at the top of every page (desktop), solid hairline surface once scrolled, slides away on scroll down / back on scroll up (`smooth-scroll.js` state classes + `header-transparent.css`). Product page: sticky buy bar replaces the header when the main Add to Cart is out of view (desktop).
- Scroll: JS inertia glide is back but adaptive — it measures its own frame times and permanently switches itself off (localStorage `alt_no_inertia`) on machines that cannot hold it; content-visibility on product cards; reveal animations shortened (`polish.css`); About hero parallax removed.
- **Editable pages (server change by Claude — Codex please cross-review):** new `server/routes/site-content.js` (public `GET /api/site-content`, admin `PATCH /api/admin/site-content {changes:{key:value|null}}`, https-only for `*.img-N` keys, plain text only) + mounted in `server.js` and `routes/admin.js`; test added (17/17 pass). Pages Home/About/Collections/Store/Contact have `data-cms` / `data-cms-img` markers (auto-tagged, 119 text blocks + 9 photos); `site-content.js` applies overrides as text/https URLs; admin **Page Content** view builds its form from the page markup itself.
- Codex review asks: (1) SQL/validation in `routes/site-content.js`, (2) should owners be able to edit more pages (Terms/Privacy) and product-page copy, (3) cache/CDN headers for `/api/site-content`.

- **RULE (owner reported scroll getting stuck twice):** never re-add a JS wheel/inertia scroll. `smooth-scroll.js` now only toggles header classes and must never call scrollTo or preventDefault on wheel/touch.

---
## ROUND 7 (Claude) — everything editable from the admin + a friendlier admin
Owner request: change every photo / text / product placement from the admin panel; make the admin easy to use.
- **New admin screens** (`admin-kit.js`, `admin-site.js`, `admin-home.js`, `admin-site.css`; work with the server AND without it):
  *Today* (start page), *Edit Website* (every text + photo of Home/Collections/Store/About/Contact + footer contact details, live preview, "Save and publish" bar, unsaved-changes guard), *Collections* (order, name, description, cover photo, show/hide, coming soon, automatic-by-tag or hand-picked products in an exact order, add/delete collections), *Products* (card grid, photos by upload/drag-drop, price/sale/stock/labels/tags/visibility). Sidebar regrouped into plain-language groups; older screens are under "More tools"; a one-line help strip sits under every screen title.
- **Other editable bits:** the 3 floating hero products on Home, the Store filter buttons (rename/hide/reorder/add) and "show these products first" order; Store `?collection=<id>` shows a collection's products in its order ("View All" links use it).
- **Storage:** one flat map `key -> string`. `page.key` text, `page.img-N` photo, `data.collections|hero|categories|storeorder` JSON. Server: table `site_content`; without a server: `localStorage alt_site_content_local_v1` (so it works when the files are opened straight from disk). `site-content.js` applies it on every public page; `site-schema.js` (GENERATED by `node scripts/build-site-schema.js`) lists every editable field — re-run it after adding `data-cms` / `data-cms-img` markers.
- **Photos:** admin resizes to <=1600px JPEG, uploads to `POST /api/admin/media` (server table `media`, served by `GET /api/media/:id`, immutable cache, magic-byte check, 3 MB / 400 photo cap). Without a server the photo is kept in the browser as a data: image (<~480 KB). `resolveImageUrl()` in `products-data.js` is the one place that decides which addresses an `<img>` may use.
- **Server changes (Codex please cross-review):** `server/routes/site-content.js` (`data.*` keys = validated JSON <=30 KB, media upload/serve), `server/product-fields.js` (`/api/media/<id>` accepted as a product photo). 18/18 server tests pass. `_headers`: `X-Frame-Options: SAMEORIGIN` + `frame-ancestors 'self'` so the admin can show a live preview of the site.
- Removed the old "Page Content" screen from `admin-live.js` (replaced by Edit Website). Footer email/phone/hours/address now read `site.email|phone|hours|address`.
- Not done / ideas: undo history for content, scheduled changes, per-product reorder on Home sections other than the hero, text formatting (text only by design), images for About-team/FAQ lists beyond the 9 tagged photos.
- **Admin look (round 7b):** sidebar replaced by a top pill navigation (Today, Website, Products, Orders, Customers, Settings) with a tab row under the title for sections that have several screens; big page title + one-line help; soft light canvas + rounded cards (`admin-skin.css`, `admin-today.js`). Today = 4 stat cards (first one dark), 14-day orders chart, dark "Quick start" card, recent orders. Old screens keep working and inherit the new card style. The old sidebar markup is still in `admin.html` but hidden by CSS.
- **Admin look (round 7c, "quiet luxury"):** warm ivory canvas + champagne accent, floating glass nav capsule, hairline cards with layered shadows, depth-lit dark cards, mono eyebrow labels, refined buttons/inputs/tables, skeleton loaders, page-enter motion. Today: stat cards with sparkline, smooth area chart (hover tooltip, Orders/Revenue toggle), recent orders with status chips, "Getting started" checklist (detects real progress). Old screens lose their duplicate title and inherit the new surfaces. Everything in `admin-skin.css` + `admin-today.js`.
- **Round 7d — ops screens + Fraud shield (Claude):** new unified screens in `admin-ops.js` / `admin-people.js` that work with the server and without it: Orders (list, filters, detail panel, status steps, wallet verify, refund, CSV), **Fraud shield** (risk score + reasons per order, repeat senders by IP/phone/email/address, block list, bulk cancel), Messages, Customers (built from orders, so guests count), Reviews, Discount codes. Server (Codex please cross-review): `orders.client_ip` column, `blocklist` table, `routes/fraud.js` (GET/POST /api/admin/blocklist, POST /api/admin/blocklist/remove), `createOrder(body, customerId, {ip})` refuses blocked ip/phone/email with 403, admin orders list returns `clientIp` + `customerId`. 19/19 server tests. Without a server the block list is `alt_blocklist_v1` and is enforced in `order-service.js validateCheckoutPayload`. Scoring lives in `analyze()` in admin-ops.js (client side, so it is one implementation for both modes).
- **Round 7e — Visual editor (Claude):** Website → *Visual editor* (`admin-visual.js`). The real page runs in a frame with `?alt-edit=1`; `site-edit-frame.js` (loaded on Home/Collections/Store/About/Contact, inert for visitors) outlines what is editable, reports clicks (text `data-cms`, photo `data-cms-img`, `.co-card[data-co]`, `.p-card[data-id]`, `.float-card[data-hero-slot]`) and drops by `postMessage` (works across file:// too). Drag collection cards, product cards (within/between collections, Store pins) or products from the admin's tray. The admin owns the draft; unsaved changes are laid over the page through `alt_preview_overlay_v1` (read by `site-content.js` only when `SITE_EDIT_MODE`). Desktop / tablet / phone preview, undo/redo, same Save bar. New editable thing = add the marker attribute and (for text/photos) re-run `node scripts/build-site-schema.js`.
