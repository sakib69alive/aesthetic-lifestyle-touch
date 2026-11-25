# Website Audit Notes — Aesthetic Lifestyle Touch

Date: 2026-11-19 · Branch: `mobile-redesign` · Scope: whole repo (all HTML pages, all JS, `server/`).
Method: code read-through + live check in the local preview (console, coupon test, `redirect=` test) + `npm audit` on `server/`.
**No code was changed** — this file is notes only. Items marked ✅ were reproduced live; the rest come from reading the code.

---

## 0. The big picture (Banglish summary)

1. **Shob data (order, user, admin, coupon, loyalty) sudhu browser-er `localStorage` e thake.** Kono customer order dile sheta *tar nijer browser-e* thake — **owner-er admin panel kokhono sheta dekhbe na.** Ekhon e live site diye real order receive kora jabe na (online payment chara, ar tate-o order server e jay na, shudhu payment record).
2. Tai "security" er ekta boro ongsho (admin login, coupon, points) **client-side only → je kew browser console diye bypass korte pare.** Ekhon real data server e na thaka-y ei bypass-er damage kom, kintu **backend add korle ei sob ekshathe critical hoye jabe.**
3. **Sobcheye urgent real risk**: (a) owner-er admin password khub weak (4-digit number) ar hash public JS e; (b) `account.html?redirect=javascript:…` diye **XSS (✅ confirmed)**; (c) payment server e **tran_id replay / status overwrite / amount-trust** bug — real taka-r jaygay.
4. Public pages-e console error nai — site UI hisabe stable.

---

## 1. CRITICAL

### C1. Orders never reach the owner (architecture)
- `order-service.js` writes orders to `localStorage["alt_orders_v1"]`; there is no `fetch`/form/email/WhatsApp anywhere for orders (only `checkout.html:1351,1405` call the payment server).
- Result: customer's order exists only in the customer's browser. `admin.js` reads the same key in the **owner's** browser → empty.
- Same for: accounts (`alt_users_v1`), returns, custom requests, reviews, loyalty points, coupons, scratch cards, admin product edits (a product price changed in admin is not visible to other visitors — they get the hard-coded `PRODUCTS` from `products-data.js`).
- Fix direction: real backend + DB (orders, users, products, coupons) and move auth/pricing/stock/coupon logic server-side.

### C2. Owner admin password is trivially weak, hash is public
- `admin-auth.js:26-27` — owner email + SHA-256 hash are in a public JS file. The hash is of a **4-digit numeric password** (confirmed: it is the well-known hash of that value). Unsalted SHA-256 → cracked instantly by lookup table.
- Anyone can also skip the password entirely: set `localStorage.alt_admin_session_v1 = {"expiresAt": <future ms>}` in the console → `AdminAuth.isLoggedIn()` (`admin-auth.js:40`) is true. The lockout (`admin-auth.js:58-72`) is also just a localStorage counter (clear the key = reset).
- **Action now:** change the owner password to a long unique one *and don't reuse it anywhere else* (if the old one is reused on Gmail/Netlify/GitHub, change those too). Long-term: real server-side admin auth.
- `ADMIN_LOCK_OFF` (`admin-auth.js:20`) is `false` now — good; make sure it is never committed as `true`.

### C3. XSS via `redirect` parameter ✅ reproduced
- `account.html:426-439` and `:474/475/549/621` do `window.location.href = params.get("redirect")` with no validation.
- `account.html?redirect=javascript:…` runs arbitrary JS on the site origin for any visitor who is already signed in (immediately) or after they sign in. Reproduced in the preview (changed `document.title` from the payload).
- Same pattern: `admin.js:3009-3010` (`admin.html?redirect=…` after admin login).
- Fix: allow only same-site relative file names (e.g. whitelist `dashboard.html|store.html|checkout.html|cms.html`), reject anything with `:` or `//`.

### C4. Payment server — a paid `tran_id` can be replayed to create unlimited "Paid" orders
- `checkout.html:1387-1433` `handlePaymentReturn()`: opens with `?payment_return=1&tran_id=…`, asks `/api/payment/status/:tranId`, and if `success` → creates a **Paid + confirmed** order from `localStorage["alt_pending_online_checkout_v1"]`.
- Nothing binds the tranId to that cart/amount/user, and a successful tranId is never "consumed". So: pay once for ৳100 → reuse the same tran_id (or any other customer's) with a different cart → paid order for any value.
- `startOnlinePayment()` (`checkout.html:1348-1369`) sends `amount` from the browser; `/init` (`payment.js:35-41`) trusts it. The order content is also from the browser → pay ৳1, order ৳50,000.
- Fix: server must own the cart/total (compute amount from server-side prices), create the order server-side, mark tran_id as used once, and verify `validation.tran_id`, amount and currency.

### C4b. `/api/payment/success` marks a payment "success" with NO gateway validation (found by Codex, confirmed in code)
- `payment.js:93` only validates when `body.val_id` is present. If a POST to `/api/payment/success` has a valid `tran_id` but **no `val_id`**, it falls into `else if (t)` at `:104-105` and runs `markTransactionStatus(tranId, "success")` — straight to success, SSLCommerz never asked.
- The attacker doesn't even need to guess the tran_id: `/init` returns it (`payment.js:72`). Flow: `/init` with amount 1 → POST `/success` with that `tran_id` → `/status` says success → `checkout.html:1408-1413` creates a **Paid + confirmed** order for any cart.
- Fix: for outcome `success`, **never** write success without a successful validator response; treat missing `val_id` as failed/ignored; mark success only from a validated response whose `tran_id`, `amount`, `currency` match the stored row; allow `pending → success/failed` only (never overwrite a settled row). This is the first thing to fix in `server/`.

### C5. Payment server — callback endpoints can be abused
`server/routes/payment.js`
- `:101-103` if the validator call merely *errors* (network blip) the row is written as `failed`; a later valid IPN may fix it, but a transient error can turn a real payment into a failed record. Verification errors should leave the row `pending` and retry.
- `:131-133` the IPN handler swallows validator errors and still replies **200 OK**, so SSLCommerz thinks it was delivered and may not retry (the code comment claims the opposite). Reply 5xx on verification failure.
- `:104-106` `/fail` and `/cancel` are unauthenticated and just call `markTransactionStatus(tranId, "failed"/"cancelled")` → anyone who knows/guesses a tran_id can flip a **successful** payment to failed (tran_id format is `TXN-<orderId>-<Date.now()>`, orderId is `PEND-<Date.now()>` → guessable). Also `/success` can downgrade an already-`success` row.
- `:93-100, 123-130` validation never checks that `validation.tran_id === tranId` (and no currency check) → a valid `val_id` from a *different* payment of a similar amount can validate someone else's pending tran. Amount tolerance is `< 1` BDT.
- `:41` `insertTransaction` is outside `try/catch` inside an `async` route (Express 4 doesn't catch it) → an exception (DB locked / duplicate) causes an unhandled rejection that can crash the Node process (DoS).
- `:35-37` `Number(amount)` can be `NaN` (passes `<= 0` check) → bad request sent to gateway.
- `:139-143` `/status/:tranId` is public and returns `orderId`/`amount`.
- `server.js:16` `app.use(cors())` — open to every origin; no rate limit, no `helmet`, no body-size/field validation, no auth on `/init` (anyone can spam sessions and fill `payments.sqlite`).
- `:83-84` `store_passwd` is put in the validator URL query string (SSLCommerz API style) — make sure access logs / proxies don't log full URLs.
- Never switch `SSLCOMMERZ_IS_LIVE=true` before C4/C5 are fixed.

### C6. Hard-coded master promo code gives unlimited rewards
- `rewards-engine.js:242,252` — `MASTER_TEST_PROMO_CODE = "SAKIB@"` is in public JS and is deliberately **not** claim-limited: unlimited scratch cards → unlimited discount coupons and 100/500 "coins" (1 coin = ৳1 by default, redeemable at checkout).
- Fix: remove it from shipped code (or gate by admin session in a server).

---

## 2. HIGH

### H1. Single-use / limited coupons give **no discount** (and are burned) ✅ reproduced
- `cart.js:236-260` `applyCoupon()` calls `bumpAdminCouponUsage()` (`cart.js:38-48`) **when the code is applied**, not when an order is placed. For `usageLimit: 1` (all reward-vault coupons from `rewards-engine.js:91`), `getAdminCoupon()` (`cart.js:30`) then returns `null` → `Cart.totals()` discount = 0 (tested: subtotal ৳20,790, discount ৳0 after applying a valid 10% single-use code; `usedCount` already 1).
- Also: applying the same code twice, or just trying it and removing it, burns it. Count usage when the order is created (and decrement/undo on cancel).

### H2. Password reset has no verification
- `account.html:628-655` + `auth.js:143-154`: "Forgot password" only checks the user exists, then lets the visitor type a new password. The "reset link sent" message (`forgot-sent`) is fake — nothing is emailed. With a real backend this would be an instant account takeover; right now it only works because accounts are local to the browser.
- Also fake: "Verification email resent." toast (`account.html:622`), `emailVerified`, `twoFA` flags (never used).

### H3. Weak password handling (customer accounts)
- `auth.js:78-81` unsalted single-round SHA-256, stored in `localStorage` (readable by any script on the origin → see C3/XSS items). Signup password rule is only "match" (strength meter is cosmetic) — `account.html:604-613`; reset requires 8 chars, signup does not.
- Session (`alt_session_v1`) has no expiry; "Remember me" is stored but ignored (`auth.js:112`).
- Login has no throttling for customers (only the owner has a localStorage lockout).

### H4. Stored/latent XSS — unescaped customer text rendered with `innerHTML`
Only `escapeHTML` in `products-data.js:15` exists, and many spots skip it. Today the impact is mostly self-XSS (data is per-browser) but it becomes **stored XSS against the admin** the moment orders/tickets sync to a server.
- Admin side (customer-controlled → admin): `admin.js:322-337,451,460` (customer name, review author, ticket subject in notifications/lists), `admin.js:2763-2765` (wallet numbers in `value="…"`), `admin.js:2940-2941` command palette labels.
- Customer dashboard: `dashboard.html:1622` (`r.reason`), `1670-1671` (address name/phone/street…), `1777` (card holder name), `1912/1915` (notification title/body), `1490/1054` (item names).
- Checkout/search/etc. print `product.name`/`img` unescaped (`checkout.html:1120-1126,1143-1146`, `search.js:269-331,417`) — safe only while product data is admin-controlled.
- `footer.js:26` injects the CMS announcement as raw HTML on every page (`wc.announcement`), `footer.js:118-119` the contact email/phone.
- Fix: one rule — escape at render (or use `textContent`); add a CSP (see M1).

### H5. Stock & totals can be manipulated, no server authority
- Prices, stock, totals, coupon validity, points redeemed are all computed and trusted in the browser (`order-service.js:173-217`, `createOrder` uses `payload.totals`). Editing `localStorage` gives free orders / unlimited stock / unlimited points (`loyalty.js:70-80`: `redeemLoyaltyPoints` result is ignored by `createOrder`, so over-redeeming still keeps the discount).
- Real inventory can't work either: stock decrement is per-browser (`order-service.js:351-358`), so two customers can both buy the last item.

### H5b. Contact form is a dead end (found by Codex, confirmed)
- `contact.html:457-475` `submitContactForm()` saves the message into `localStorage["alt_tickets_v1"]` and shows the success panel. It is never sent anywhere, so the store never sees it, while the customer thinks support will reply.
- Until a backend/email service exists: send it to an email/WhatsApp/form service (or at least show the phone/email prominently and don't show "message sent").

### H5c. Pending online-checkout is one shared slot
- `checkout.html:1345-1349` stores the pending payload under a single key `alt_pending_online_checkout_v1`; `handlePaymentReturn()` (`:1393-1415`) doesn't compare the returned `tran_id` / amount / order ref with that payload. Two checkout tabs (or a retry) can attach tab A's payment to tab B's cart. Fix: key the payload by a server-issued order/tran id and verify amount on return.

### H6. Online payment captured but order may not exist
- `checkout.html:1411-1412`: if the payment succeeded but `createOrder()` fails (stock changed, validation) → shows the *failure* screen and the money is already taken; `PENDING_ONLINE_KEY` is kept but there's no retry/refund path.
- If the customer closes the tab / switches device after paying, the IPN marks the transaction `success` on the server but **no order is ever created** (orders are only created from the browser after redirect).
- `checkout.html:823` `PAYMENT_SERVER_URL = "http://localhost:4000"` — on the live Netlify site online payment cannot work (and mixed-content blocked). `DEPLOYMENT.md` mentions this; make the UI hide "online payment" until configured.

### H7. Dependency vulnerabilities in `server/` (`npm audit --omit=dev`)
- `proxy-addr` — **critical**, `body-parser` — **high** (DoS), `qs` — moderate (DoS). All fixable with `npm audit fix` (express 4.19.x → latest 4.x).
- `node:sqlite` is experimental (Node 22+); pin Node version in hosting.

---

## 3. MEDIUM

- **M1. No security headers / CSP.** No `_headers` file, no `<meta http-equiv="Content-Security-Policy">`. Missing: CSP, `X-Frame-Options`/`frame-ancestors` (admin & checkout can be framed → clickjacking), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`. Netlify `_headers` file is the easy place.
- **M2. `localStorage` quota crashes.** Admin media/product images are stored as base64 data-URLs (limit 4 MB *file* → ~5.3 MB string, `admin.js:2008-2014`, `cms.js:928-942`), review photos, avatars (`dashboard.html:1838-1847` — no size limit/compression) and the whole order history share the ~5 MB origin quota. When it fills, *every* `setItem` throws (most calls are not in `try/catch`): orders, login, cart silently fail — and in `createOrder` stock is decremented **before** `saveOrder` (`order-service.js:219-220`) so a failed save loses stock.
- **M3. CSV formula injection.** `admin.js:1872-1874` `exportCSV` doesn't neutralise leading `= + - @`; customer names/addresses/ticket text go straight into orders/customers/returns CSV (opens in Excel → formulas run). Prefix such cells with `'`.
- **M4. Order/return state machines are unguarded.**
  - `advanceOrderStatus` (`order-service.js:247-298`) allows any transition: `cancelled` → `cancelled` or `cancelled` → `returned` restores stock **twice** (`:267-269`); `delivered` → `cancelled` keeps already-earned loyalty points and scratch card.
  - `resolveReturnRequest` (`returns.js:202-211`) is not idempotent → resolving twice credits store-credit points twice; refund amount isn't capped to the order value; `submitReturnRequest` doesn't re-check order ownership, items or the 14-day window (UI only).
  - Store-credit refunds are logged as type `"earned"` (`loyalty.js:100`) → inflates tier progress (`rewards-engine.js:197-199`).
- **M5. Profile email/phone edit has no validation or uniqueness check** (`dashboard.html:1849-1856`; signup checks it, edit doesn't). Setting your email to another account's email makes `Auth.login`/`findByIdentifier` ambiguous (first match wins). Empty name allowed.
- **M6. Coupons.** `WELCOME10` is hard-coded and unlimited-use (`cart.js:15`); reward coupon `customerId` lock and `usageLimit` are client-checked only; coupon type `percentage` > 100 or negative `value` isn't validated (admin side).
- **M7. Misleading trust claims on the live site.** Footer says "Encrypted Payments", "Secure Checkout", "Verified Store", lists Visa/Mastercard/Amex (`footer.js:75-84`) while online payment isn't deployed; the dashboard asks users to type a **full card number** for "saved payment methods" (`dashboard.html:1801-1822`; only the last 4 are kept, but the field is unused at checkout and trains users to enter cards into a non-payment form). Remove or label as demo.
- **M8. Cart drawer vs checkout totals disagree.** `cart.js:12-14,198` uses a fixed ৳60 shipping + ৳15,000 free-shipping threshold, checkout uses admin delivery settings (`checkout.html:840-856`). Customer can see two different totals.
- **M9. `robots.txt` is the only protection for `admin.html`/`cms.html`** (they do have a `noindex` meta, good) — but the admin URL is still public and both pages load fully before the gate runs.

---

## 4. LOW / cleanup

- Stray file `shop.html.html` (old store page, not linked anywhere, publicly reachable at `/shop.html.html`) — delete.
- No `404.html`, no `sitemap.xml`; `_redirects` only maps `/` → `Home.html`.
- SEO: **no** `<meta name="description">` or Open Graph tags on any page; product pages are rendered client-side from JS so Google/WhatsApp previews show nothing product-specific. `index.html` has no viewport/lang noise but is just a redirect (fine).
- `target="_blank"` without `rel="noopener"` in `account.html:347` (terms link).
- Many inline handlers (`onerror=`, `onclick=`) → blocks a strict CSP; move to `addEventListener` when adding CSP.
- Duplicate stylesheet loading for Google Fonts on every page (preload-ish `media=print` + normal link both present), 14 `<script>` tags per page, some without `defer` (`products-data.js`, `cart.js`, `auth.js`, `theme.js`, `loader.js`, `mobile-ui.js`) → slower first paint.
- `Auth.signup` ids are `"u_" + Date.now()` (collision possible), order/return/request numbers are a per-browser counter (`ALT-2026-000001` will repeat across customers on different devices — duplicate order numbers once real orders sync).
- `getPromoCode`/claim cooldown (`rewards-engine.js:234-248`) is an in-memory variable → refresh resets it.
- Demo/test data (`demoProduct(...)` in `products-data.js:62`) ships to production visitors; `CONTEXT_IMG`/images are hot-linked from Unsplash.
- `server/payments.sqlite` exists locally (gitignored — good); `.env` is gitignored — good. No secrets found in git history (checked env/key/sqlite file names across all commits).
- Checkout login gate (`checkout.html:1481`) and all "sign in required" rules are client-side only.

---

## 5. Suggested order of work

0. **Do not enable real payments or take real orders yet** (C1, C4, C4b). Both Codex and this audit agree on that.
1. **Today (no backend needed):** fix C4b in `payment.js` (a few lines); change owner password (C2); fix `redirect=` validation in `account.html` + `admin.js` (C3); remove `SAKIB@` (C6); fix coupon usage counting (H1); `npm audit fix` in `server/` (H7); add `_headers` (M1); delete `shop.html.html`.
2. **Before turning on online payments:** C4 + C5 + H6 (server-side amount/cart, one-time tran_id, ignore `/fail` for settled rows, `try/catch`, rate limit, restrict CORS to the site origin, set `PAYMENT_SERVER_URL`, `SERVER_BASE_URL`, `SITE_BASE_URL` for production).
3. **Before taking real orders:** C1/H5 — real backend (orders, users, products, stock, coupons, loyalty) with server-side auth, then re-do H2/H3 (email-token reset, bcrypt/argon2, sessions) and escape/CSP (H4).
4. Then M-/L- items.
