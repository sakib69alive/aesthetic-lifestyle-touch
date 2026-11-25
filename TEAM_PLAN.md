# TEAM PLAN — Claude (leader) + Codex

Goal: make the store safe to take real orders. Read `AUDIT_NOTES.md` first (finding ids C1…L below refer to it).
Approach: keep the static frontend, turn `server/` into the real backend (orders, payments, contact, admin auth). No framework rewrite.

## Ground rules
- **Each person edits only their own files** (lists below). Never touch the other's files; ask via notes in `HANDOFF.md`.
- Work on separate branches: `codex/backend`, `claude/frontend`. Do not push to `main`.
- After finishing, each reviews the other's diff (`git diff main..<branch>`) and writes findings in `HANDOFF.md`. Leader (Claude) does the final check of both.
- No secrets in git. No real SSLCommerz live mode until Phase 4 passes.

## API contract (both sides build to this; change only via HANDOFF.md)
Server owns all prices/stock/coupons. Seed catalog from `products-data.js` into `server/products.json`.
- `POST /api/orders` body `{items:[{productId,qty,color,size}], customer:{name,email,phone}, shippingAddress, deliveryMethod, paymentMethod, couponCode, notes}` → server recomputes subtotal/discount/shipping/tax/total, checks stock, creates order `status=pending`, returns `{ok, orderId, total}`. Client totals are ignored.
- `POST /api/payment/init` body `{orderId}` → server uses the stored order total (never a client amount) → `{ok, gatewayUrl}`.
- `/api/payment/success|fail|cancel|ipn`: `success` becomes paid ONLY after SSLCommerz validator returns VALID with matching `tran_id`, amount, currency; a settled row never changes; validator errors keep `pending` and IPN replies 5xx; a `tran_id` is consumed once; success redirect carries `orderId`.
- `GET /api/orders/:id/status?token=…` public status for the customer (random token returned at create).
- `POST /api/contact` body `{name,email,subject,message}` → stored in DB (+ email later), rate limited.
- Admin: `POST /api/admin/login` (server-side, hashed with bcrypt/argon2, lockout, httpOnly+Secure+SameSite cookie), `GET /api/admin/orders`, `PATCH /api/admin/orders/:id/status`, `GET /api/admin/tickets`.
- CORS only for `SITE_BASE_URL`; helmet; rate limits; JSON body limit; input validation on every route.

## Phase 1 — quick wins (parallel, ~1 day)
**Codex (files: `server/**` only)**
1. C4b/C5: fix `payment.js` exactly as the contract says; `try/catch` all async routes; `npm audit fix`; helmet + rate limit + restricted CORS; validate `amount` NaN.
2. DB: add `orders`, `tickets`, `admin_users` tables in `server/db.js`.

**Claude (files: `account.html`, `admin.js`, `cart.js`, `rewards-engine.js`, `footer.js`, `_headers` (new), `shop.html.html` delete)**
1. C3: whitelist `redirect=` (account.html, admin.js).
2. C6: remove `SAKIB@`. H1: count coupon usage at order time, not on apply.
3. M1: add `_headers` (CSP, X-Frame-Options, nosniff, Referrer-Policy). M3 CSV injection fix.
4. H4: escape unescaped customer text (admin.js, dashboard.html, search.js, checkout.html), footer announcement.
5. Owner changes admin password himself (C2) — not code.

## Phase 2 — orders reach the owner (parallel, ~2-3 days)
**Codex:** implement `/api/orders`, order status, `/api/contact`, admin login + admin order/ticket endpoints, products.json seed, stock decrement in a DB transaction (no oversell), unique order numbers.
**Claude:** `checkout.html`, `contact.html`, `order-service.js`, `dashboard.html` order list, `admin.js` orders/tickets views → call the API; set `PAYMENT_SERVER_URL` from one config file `config.js` (new, mine); remove client-side totals trust; show real error states.

## Phase 3 — accounts & rewards server-side (later)
Customer signup/login/reset by email token, sessions, coupons/loyalty/scratch cards/returns moved to DB. Codex = server routes, Claude = frontend wiring.

## Phase 4 — go-live test (both)
1. Place an order from phone A → it appears in admin on device B (and contact message too).
2. SSLCommerz **sandbox**: pay → order Paid once; replay same `tran_id` → rejected; POST `/success` without `val_id` → rejected; `/fail` after success → ignored.
3. Run `npm audit`, header scan, XSS probes (`redirect=javascript:`, `<img onerror>` in names).
4. Only then deploy server (Render/Railway), set env vars, switch `SSLCOMMERZ_IS_LIVE=true`.

## Review checklist (for the cross-check)
- Server never trusts client price/total/stock/coupon.
- No status change on a settled transaction.
- Every route validates input and has try/catch.
- No secrets, no `localhost` URLs in production code.
- All user text escaped at render.
