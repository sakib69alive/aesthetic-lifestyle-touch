# GO-LIVE TODO — Aesthetic Lifestyle Touch

Short working list of what to do when real data starts. The full technical steps are in `GO_LIVE.md`;
this file is the "what do I do, in order" version, plus the rules that keep demo data away from real data.

## A. Keeping demo data away from real data

Current state (2026-11-29): demo orders, demo customers, demo messages and demo finance batches were removed from
`server/payments.sqlite`. A backup from before the removal is in `E:\website\_demo-removal-backup\`.

Rules that now protect you:
- Every demo row has an id that starts with `demo-` (finance demo batches carry `demo: true`). Real data never does.
- `node server/seed-demo.js` now **refuses to run** if the database has any real order or customer, or if `NODE_ENV=production`.
  (`--force` overrides it — only ever on a throw-away copy of the database.)
- `node server/seed-demo.js --remove` deletes only the `demo-` rows. It is safe to run any time.
- The admin screens already hide demo orders as soon as the first real order exists (`hasAnyRealOrders()` in `order-service.js`).
- Never run the demo seed against the live database. For trying things out, copy the database file and point `DATABASE_PATH` at the copy.

Still demo until you replace it:
- [ ] **Product catalog** — `products-data.js` (`demoProduct(...)` lines, ids 9+ and the "Demo/test inventory" block) and
      `server/products.json`. Replace with the real products, prices, stock, photos and descriptions.
- [ ] Placeholder photos (Unsplash links in the demo products, `home-reveal-*.jpg`) — swap for your own photos.
- [ ] Browser-only demo orders in your own browser's local storage (admin → clear site data once, or ignore: they hide automatically after the first real order).

## B. What to do, in order, on go-live day

1. [ ] Put the real products in (see above) and check prices, stock, delivery charges and the 8% tax rule.
2. [ ] Fill real contact details, address, social links, opening info (Admin → Edit Website; also `site-content.js`).
3. [ ] Buy the domain. Site and API must share one registrable domain (`yourshop.com` + `api.yourshop.com`).
4. [ ] Host the API (`server/`, Node 24.7+) with a persistent disk. Set the env vars from `GO_LIVE.md` §2
       (`SITE_BASE_URL`, `SERVER_BASE_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, `DATABASE_PATH`, `TRUST_PROXY=1`).
5. [ ] Set `API_BASE_URL` in `config.js`, deploy the static site (Netlify). Add `sitemap.xml` and the `Sitemap:` line in `robots.txt`.
6. [ ] Sign in at `/admin.html`, change nothing else until the first backup works: run `node server/backup.js <folder>` and confirm a file appears.
7. [ ] Run the launch test in `GO_LIVE.md` §6 (COD order, message, status changes, stock limit, wrong-password lockout).
8. [ ] Review Privacy Policy and Terms pages with the real business name and details.
9. [ ] Start with Cash on Delivery only. Add SSLCommerz/bKash later: sandbox first, then live keys, `SSLCOMMERZ_IS_LIVE=true`.
10. [ ] Turn on the fraud shield checks (`TRUST_PROXY=1` must be set) and watch the first week of orders.

## C. After launch (weekly)
- [ ] Back up the database file (`server/backup.js`) and keep a copy off the server.
- [ ] Check Orders → Fraud shield, Messages, and low stock.
- [ ] Never re-run demo seed scripts. If something looks like demo data, run `node server/seed-demo.js --remove`.
