# Aesthetic Lifestyle Touch Store API

Use Node.js 22.13 or newer. Run npm ci and npm start from server/. Copy .env.example to .env outside version control and set the storefront origin, public API URL, and persistent DATABASE_PATH. Serve the API over HTTPS under the storefront origin or a same-site HTTPS subdomain. If using a reverse proxy, configure TRUST_PROXY=1 only when the API receives traffic exclusively through a trusted single-hop proxy that overwrites forwarded headers.

## Admin setup

Set ADMIN_EMAIL and ADMIN_PASSWORD_HASH. The hash format is a 16-byte random salt in hex, a colon, then a 64-byte Node scrypt digest in hex. To provision from PowerShell without putting a password in shell history, run the following from server/ and copy only the printed hash to the server's environment configuration.

```powershell
$altAdminSecret = Read-Host "New admin password" -MaskInput
try {
  $altAdminSecret | node -e 'const c=require("node:crypto");const password=require("node:fs").readFileSync(0,"utf8").replace(/\r?\n$/,"");if(password.length<16||password.length>256)throw Error("Use 16 to 256 characters");const salt=c.randomBytes(16);console.log(salt.toString("hex")+":"+c.scryptSync(password,salt,64).toString("hex"));'
} finally {
  Remove-Variable altAdminSecret
}
```

A changed hash for the same email revokes that account's active sessions at startup. Changing the configured email adds a different admin record. Revoke the previous account and its sessions in the database during an email rotation.

## Checkout integration

- POST /api/orders accepts product IDs, quantities, optional color and size, customer and address data, delivery method (standard or express), and payment method (cod or online). The response contains orderId, total in BDT and a random token. Keep the token private and store it by order ID.
- GET /api/orders/:id/status?token=... returns status and paymentStatus. Avoid logging the status token. GET status can be polled after the browser returns to checkout with orderId.
- POST /api/payment/init accepts orderId and returns gatewayUrl. It uses the stored order total. Start it only after order creation. A definitive gateway initialization rejection permits retry. After an ambiguous gateway or network error, reconcile the existing transaction before starting another payment. A browser return from fail or cancel does not settle the transaction.
- POST /api/contact saves a support ticket. The admin can retrieve it from GET /api/admin/tickets.
- POST /api/admin/login accepts email and password. Use credentialed requests and the configured storefront origin. Admin order and ticket lists accept offset, and each page contains up to 100 results. PATCH /api/admin/orders/:id/status advances the order. POST /api/admin/logout clears the session.

The initial products are the storefront's demo catalog. Replace demo pricing and stock before taking real orders. Existing inventory counts are preserved on restart. Checkout currently supports WELCOME10, the existing 8% checkout tax rule, and standard/express delivery. Confirm the store's pricing rules before launch.

Use SSLCommerz sandbox and a publicly reachable HTTPS callback URL for the gateway integration test. Keep SSLCOMMERZ_IS_LIVE=false until the storefront, owner device, and gateway pass the launch checks.
