# Roadmap & extensibility

## Phase status

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Brand + public website (home, how it works, personal shopper, locker, shipping, pricing, FAQ, contact, legal, SEO) | ✅ |
| 2 | Cognito auth (two pools) + customer dashboard | ✅ |
| 3 | Locker management (address, items, photos, expected packages, storage) | ✅ |
| 4 | Personal shopper workflow | ✅ |
| 5 | Admin portal (RBAC, customers, lockers, requests, shipments, payments, support, content, config, audit) | ✅ |
| 6 | Quotation / payment workflow (Razorpay checkout + webhook, manual fallback, refunds, locked FX) | ✅ — Razorpay keys pending (see `docs/payments.md`) |
| 7 | Shipping / tracking (consolidation, carriers abstraction, timeline) | ✅ — carrier APIs pending |
| 8 | E-commerce / catalog (products, categories, collections, restrictions, cart → store order) | ✅ MVP — product pages pre-rendered at build time for SEO (`/shop/<slug>/`); new products appear at the next build (Publish shop pages workflow) |
| 9 | Notifications (e-mail + in-app, templates, storage reminders) | ✅ — WhatsApp status updates built (see [whatsapp.md](whatsapp.md)); promotions built; SMS pending |
| 10 | Production hardening & AWS (Terraform, WAF, alarms, CI/CD) | ✅ IaC — first real deployment pending |

## How to extend

**Payment provider (Stripe, PayPal, Japanese methods)** — Razorpay is implemented in
`backend/src/integrations/razorpay.ts` and is the reference. Implement `PaymentProvider`
in `backend/src/integrations/payments.ts` (hosted checkout → `nextAction: REDIRECT`; implement
`parseWebhook` with signature verification), register it in `container.ts`, add a public webhook
route that calls `recordPayment`-equivalent logic with `SYSTEM` actor, store keys in the
`payment-providers` secret.

**Carrier API (DHL, FedEx, UPS, India Post)** — implement `CarrierAdapter.createLabel` /
`fetchTracking`, register in `CarrierRegistry`, add a scheduled job that polls active shipments
and calls `addTrackingEvent` with source `CARRIER`.

**WhatsApp / SMS** — implement `NotificationChannelSender` (e.g. WhatsApp Business Cloud API or
SNS SMS) and add it to `extraChannels`; customers opt in via notification preferences.

**New language** — add `frontend/src/i18n/ja.ts` mirroring `en.ts`, add it to `LOCALES`, and
create localized CMS pages (`locale` field). Notification templates can be overridden per event.

**Customer benefits** — Phase 1 (discount codes and automatic offers) is built: see
[benefits.md](benefits.md). Next: RootsLocker Credit (rewards wallet with a ledger), referrals, then
membership tiers, all through the same benefits module.

**Other planned capabilities** — subscription lockers, corporate accounts &
bulk gifting, supplier portal, affiliates, multi-warehouse (`warehouseId` already on lockers),
mobile app (reuse the REST API and Cognito pools), OpenSearch for catalog/customer search.
