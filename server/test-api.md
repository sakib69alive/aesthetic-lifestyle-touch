# Store API regression tests

From server/, run npm ci, then run node --test test-api.js with Node.js 24.7 or newer.

The suite uses an in-memory database, ephemeral admin credentials, direct route invocation and a stubbed SSLCommerz gateway. It checks server pricing when client totals disagree, transaction rollback on insufficient stock, ignored callbacks without validation, pending state after a gateway error, rejected duplicate IPNs, and paid status after a late failure callback. It also checks browser return after IPN, Argon2id admin login, session cookie flags and idempotent cancellation restocking.

For browser and SSLCommerz integration, use a test deployment and sandbox merchant account. Place an order and a contact request from a separate device, open the admin view, and verify both records. Pay a sandbox order and check its token-gated status after the browser returns. Verify that the order appears once as paid in the admin view.

Round 2 also checks payment retry and expiry, coupon usage rollback, DB-backed catalog changes, COD payment collection, account order ownership, return/refund processing and a one-time password reset with a stubbed mail webhook.
