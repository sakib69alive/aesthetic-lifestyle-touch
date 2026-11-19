# Aesthetic Lifestyle Touch Store API

Use Node.js 24.7 or newer. Run npm ci and npm start from server/. Copy .env.example to .env outside version control and set the storefront origin, public API URL, and persistent DATABASE_PATH. Both cookies are SameSite=Strict. Serve the storefront and API over HTTPS on the same registrable domain, for example shop.x.com and api.x.com. For split origins, use credentialed fetch calls and set SITE_BASE_URL to the actual storefront origin. Set TRUST_PROXY=1 only when the API is reachable exclusively through a trusted single-hop proxy that overwrites forwarded headers. Then per-IP rate limits use the client IP.

## Admin setup

Set ADMIN_EMAIL, ADMIN_PASSWORD_HASH and SESSION_SECRET. Use the hash format argon2id:<32 hex salt>:<64 hex tag>. Generate SESSION_SECRET independently from 32 cryptographically random bytes encoded in hex. Rotating it invalidates existing sessions. To provision from PowerShell without putting a password in shell history, run the following from server/ and copy only the printed hash to the server's environment configuration.

```powershell
$altAdminSecret = Read-Host "New admin password" -MaskInput
try {
  $altAdminSecret | node -e 'const c=require("node:crypto");const password=require("node:fs").readFileSync(0,"utf8").replace(/\r?\n$/,"");if(password.length<16||password.length>256)throw Error("Use 16 to 256 characters");const salt=c.randomBytes(16);const tag=c.argon2Sync("argon2id",{message:Buffer.from(password),nonce:salt,parallelism:1,tagLength:32,memory:19456,passes:2});console.log("argon2id:"+salt.toString("hex")+":"+tag.toString("hex"));'
} finally {
  Remove-Variable altAdminSecret
}
```

A changed hash for the same email revokes that account's active sessions at startup. The configured email is the only admin account eligible for login or session use.

## Checkout integration

- POST /api/orders accepts product IDs, quantities, optional color and size, customer and address data, delivery method (standard or express), and payment method (cod or online). The response contains orderId, total in BDT and a random token. Keep the token private and store it by order ID.
- GET /api/orders/:id/status?token=... returns status and paymentStatus. Avoid logging the status token. GET status can be polled after the browser returns to checkout with orderId.
- POST /api/payment/init accepts orderId and returns gatewayUrl. It uses the stored order total. Start it only after order creation. An unsuccessful init or browser fail/cancel releases the current attempt. Retry uses the same order ID with a fresh gateway transaction. Unpaid online orders expire after 30 minutes and release inventory. Earlier attempts remain available for verification. The first verified payment can settle an active order. Verified duplicate or post-cancellation charges appear in the admin reconciliation queue for refund.
- POST /api/contact saves a support ticket. The admin can retrieve it from GET /api/admin/tickets.
- POST /api/admin/login accepts email and password. Use credentialed requests and the configured storefront origin. Admin order and ticket lists accept offset, and each page contains up to 100 results. PATCH /api/admin/orders/:id/status advances the order. POST /api/admin/logout clears the session.

The initial products are the storefront's demo catalog. Replace demo pricing and stock before taking real orders. Existing inventory counts are preserved on restart. Checkout seeds WELCOME10 and accepts active server-managed coupons. It retains the existing 8% checkout tax rule, and standard/express delivery. Confirm the store's pricing rules before launch.

Set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWD from the merchant console. Use SSLCommerz sandbox and a publicly reachable HTTPS callback URL for the gateway integration test. Keep SSLCOMMERZ_IS_LIVE=false until the storefront, owner device, and gateway pass the launch checks.

## Round 2 endpoints

| Endpoint | Input and result |
| --- | --- |
| GET /api/products | Lists enabled products with inventories and prices from SQLite. |
| GET and POST /api/admin/products | Includes disabled products. Create with name, price, stock and optional salePrice, colors, sizes and enabled. |
| PATCH /api/admin/products/:id | Updates supplied catalog fields. A supplied stock is the new available count. |
| GET and POST /api/admin/coupons | Lists or creates coupons with code, type, value, optional minPurchase, maxDiscount, expiry, usageLimit and customerId. Expiry is Unix milliseconds. Prices and amount caps are BDT. Percentage value is 0–100. |
| PATCH /api/admin/coupons/:code | Disable with enabled set to false. |
| GET /api/admin/payment-reconciliation | Lists verified extra or late payments that need reconciliation. |
| POST /api/admin/payment-reconciliation/:tranId/refund | Records a completed external refund reference for the reconciled payment. |
| POST /api/admin/orders/:id/refund | Records a completed external full refund reference for a paid order that was returned or has yet to ship. |
| POST /api/customer/signup, /login, /logout | Signup takes name, email and password. Login takes email and password. Signup and login issue a cookie. |
| POST /api/customer/password-reset and /password-reset/confirm | Request with email. Confirm with token and new password. Confirmation invalidates existing sessions. |
| GET /api/me, /api/me/orders | Customer profile and orders owned by the current cookie. Pass credentials and place orders through the configured storefront origin to link them. Guest and old local orders remain separate. |
| GET /api/me/loyalty, /api/me/scratch-cards, /api/me/returns | Customer points history, scratch cards and return history. |
| POST /api/me/scratch-cards/:orderId/claim | Claims the card once after the return window, provided the order is still delivered and paid. |
| POST /api/me/orders/:orderId/return | Request a full order return with reason within 14 days of paid delivery. |
| GET /api/admin/returns, PATCH /api/admin/returns/:orderId | List requests or update a pending one to approved or rejected. Mark an approved order returned on receipt. |

Mark an order delivered only after handover. For COD this records payment as collected in the same transaction. Refund endpoints record actions the merchant already performed with the gateway or another approved channel. Returned stock requires an explicit inventory update after inspection.

Checkout takes optional points. Signed-in customers can redeem from 100 points at 1 BDT each without reducing the amount due to zero. Delivery awards a point for every 100 BDT paid and a scratch card. Cancellation or a recorded full refund reverses points and releases coupon usage for that order. Scratch card prizes use the storefront default pool. Unclaimed cards are ineligible while the return is pending or approved.

## Transactional reset email

Set RESET_EMAIL_WEBHOOK_URL to your trusted HTTPS mail service and RESET_EMAIL_WEBHOOK_SECRET to its bearer credential. The API POSTs a JSON object with to and resetUrl. Configure the webhook to send that link to the supplied recipient. The link goes to account.html with reset_token in the URL fragment. The storefront reads it, clears the fragment and submits the new password to the confirmation endpoint. Tokens expire after 20 minutes and are consumed once. Without a configured webhook the request endpoint returns 503.

## Configurable checkout and wallet review

- GET /api/checkout/settings returns enabled deliveryMethods, freeShippingThreshold and merchant walletNumbers. A blank wallet number means that method is unavailable. Render settings labels and contact details as text.
- Admin GET/PATCH /api/admin/checkout/settings reads or updates checkout settings. Include deliveryMethods as the complete list when replacing it. Each method has id, label, eta, etaDays, priceDhaka, priceOutside and enabled. Set freeShippingThreshold to null to disable threshold-based free shipping. Wallet numbers can be patched independently.
- Send deliveryMethod pickup without shippingAddress for free pickup. COD and online checkout still work, as do account points. Orders return subtotal, discount, shipping, tax, pointsDiscount and total in BDT.
- For manual transfer, send paymentMethod bkash, nagad or rocket and walletTransactionId. Display the configured merchant wallet number before the transfer. The API does not collect PINs or OTPs. Storefront status is pending-verification until the merchant reviews the transfer.
- The admin order list contains wallet.reference, wallet.recipient and wallet.status. Before approving, match the provider, reference, destination and received amount against merchant wallet records. PATCH /api/admin/orders/:id/wallet-payment with status verified and amount in BDT to confirm it, or status rejected to cancel and restore the reservation. A verified receipt cannot be reused.

## Admin reporting and ticket lifecycle

- GET /api/admin/customers accepts offset and returns customers with id, name, email, orderCount and totalSpent. Order count includes every linked order. Total spent is the amount on orders currently marked paid, in BDT.
- GET /api/admin/stats returns daily, lowStock and pendingPaymentCount. Daily contains the last 30 calendar days in Bangladesh time, including today. Orders are counted by placement day. Revenue uses the payment or COD delivery date and excludes refunded orders. Low stock lists enabled products with at most five units. Pending payment counts active unpaid orders, including COD and unreviewed wallet receipts.
- PATCH /api/admin/tickets/:id takes a status of open or closed. New and pre-migration tickets default to open. The existing ticket list includes status.

## Order notification webhook

Order email shares RESET_EMAIL_WEBHOOK_URL and RESET_EMAIL_WEBHOOK_SECRET with password reset. Configure the receiver to keep handling the existing reset payload {to, resetUrl}. The same HTTPS endpoint receives order.created when checkout commits and order.status_changed for a committed payment, fulfillment update, refund or cancellation. Its JSON payload has type, to, orderId, status, paymentStatus, total and currency (BDT). Total is the order total. Responses outside 2xx produce a structured warning. Order email delivery is best-effort and runs independently of the order response. The API stores no email delivery queue.

## Operations

GET /api/health returns database up with 200 when the orders table is readable and database down with 503 when it is unavailable. From server/, run node backup.js <backup-folder> using the same DATABASE_PATH environment variable as the API. The script uses SQLite's online backup API and checks the copy before reporting success. Each completed copy resides at store.sqlite within a new alt-backup-* subdirectory. Use a private backup folder with restricted permissions. Treat the copy as sensitive customer data.

Routine diagnostics are JSON lines with time, level and event. Order email failures also name the event type. Logs omit customer identifiers, addresses, request bodies, token-bearing URLs and secrets.

### Coupon preview

POST /api/coupons/preview accepts code and subtotal (BDT, up to two decimal places). Use a credentialed request from the configured storefront origin for customer-specific coupons. The response includes ok, type, discountBDT for merchandise, and freeShipping. If a shipping coupon has a cap, the response also includes maxShippingDiscountBDT. Apply the lesser of the delivery charge and that cap in the preview. Coupon preview never uses up a redemption. Checkout validates the coupon again against its server-calculated subtotal and current availability. Preview requests are limited to 30 per IP per minute.

## Catalog, reviews and customer data

- GET /api/products returns the storefront product shape. The 40 bootstrap products come from products-data.js. Admin product create/update also accepts brand, img (HTTPS URL), gallery (up to 12 HTTPS URLs), desc, tags (up to 20 slugs), badge and specs (up to 24 string values). Inventory remains authoritative. The catalog uses the generated seed rating and count until approved reviews are available.
- GET /api/products/:id/reviews returns approved reviews and helpful counts. Optional offset paginates in groups of 50. POST /api/me/reviews accepts productId, rating, text and optional photos (up to three HTTPS URLs). The customer needs a delivered order with that product. Reviews start pending. POST /api/reviews/:id/helpful records one vote per account or one anonymous vote per UTC day and IP hash. The server stores photo URLs only.
- GET /api/admin/reviews supports optional status and offset. PATCH /api/admin/reviews/:id accepts status (approved or rejected), optional pinned and reply. Use an empty reply to clear it. Render review text, author and reply as plain text.
- GET and POST /api/me/addresses list and save up to ten addresses. PATCH and DELETE /api/me/addresses/:id update or delete an owned address. The fields match checkout, with label, name, phone and isDefault added. Name, street, division and district are required.
- Signed-in POST /api/contact with credentials from the storefront origin attaches the ticket to that account. GET /api/me/tickets lists the account's tickets. Existing guest tickets are unlinked.
- POST /api/custom-requests accepts name, email, phone, productName, description, optional HTTPS referenceUrl, optional budget and urgency (low, normal, high or urgent, case-insensitive). Signed-in requests are linked to their account and may omit name and email. GET /api/me/custom-requests lists account-owned requests. Admin GET /api/admin/custom-requests lists all requests. PATCH /api/admin/custom-requests/:id accepts status and optional quotation {amount, notes} in BDT. Owners respond once to a quoted request via POST /api/me/custom-requests/:id/respond with {accept: boolean}. Status changes here record workflow progress and do not initiate payment.

## Deploy with Docker or Render

Build locally with docker build -t alt-store-api ./server. Supply environment settings outside the image and mount a writable volume at /var/data. The Docker image defaults DATABASE_PATH to /var/data/store.sqlite. The container runs as the non-root node user. If the mounted volume overrides the directory permissions, provision it for the container user (UID 1000 in this image) before running the API.

In Render, create a Blueprint using server/render.yaml as the Blueprint path. It defines one paid web service and a persistent disk at /var/data. Set DATABASE_PATH to /var/data/store.sqlite, set SITE_BASE_URL and SERVER_BASE_URL to the actual HTTPS origins, then fill in admin, payment and mail settings as needed. Keep SSLCommerz in sandbox mode during verification and ensure the disk is writable by the container user. Use the existing backup script before migrations on a database containing real orders.

Reference: https://render.com/docs/blueprint-spec and https://render.com/docs/disks
