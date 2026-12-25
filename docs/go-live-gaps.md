# Go-live gap checklist

Findings from a pre-launch review of `https://dev.rootslocker.com` and the source code.
Complements the [go-live checklist](deployment.md#go-live-checklist). Tick items as they are done. Last reviewed 16 Dec 2026.

## Blockers

- [ ] **Rate card renewals before they expire.** FedEx International Priority is valid to **31 Dec 2026** and India Post (RootsLocker Economy) to **15 Jan 2027**; after that the calculator and Plans & Pricing show "quote required". Load the 2027 cards and ask FedEx whether GST is included and which zone covers the US Western Region ([rate-cards.md](rate-cards.md#contracted-rate-cards-fedex-and-india-post)).
- [ ] **Storage policy** confirmed (`storagePolicyConfirmed` is `false`; defaults: 45 free days, ₹25/day).
- [ ] **Warehouse address** set (code uses `ADDRESS TO BE CONFIGURED` until then). The India Post card assumes origin PIN 673001.
- [ ] **Registered address and jurisdiction** set in Admin → Configuration → Business (both still say `… TO BE CONFIGURED` and appear on the legal pages).
- [ ] **Legal pages** reviewed by a lawyer and saved under Content; business details and grievance officer filled in.
- [ ] **Real contact details**: a monitored `security@` mailbox, confirm the WhatsApp number in config, enquiry alert recipients.
- [ ] **Payments**: live Razorpay keys and webhook secret stored in `rootslocker-production/payment-providers` (while any value says `PLACEHOLDER`, payments fall back to MANUAL), then one small real payment and refund. `payment_provider = "RAZORPAY"` is already set in every environment.
- [ ] **Foreign-currency payments**: Razorpay International Payments enabled for GBP, EUR, CAD, AUD and JPY, then added to `razorpay_currencies` (production is `["INR"]` today).
- [ ] **SES** production access + DKIM confirmed in the production account (`cognito_email_via_ses = true` is already set in every environment; sign-up codes and resets depend on SES).
- [ ] **Production environment**: `terraform.tfvars`, `admin_allowed_cidrs`, alarm emails confirmed, admin MFA enrolled, `cognito_threat_protection`, `terraform plan` against the AWS provider.
- [ ] Production frontend built with `NEXT_PUBLIC_STAGE=production` (dev serves `Disallow: /` and `noindex` by design).
- [ ] Exchange-rate auto-update enabled and run once (dev rates are rounded, static-looking values).
- [ ] Staging walkthrough (sign-up → locker → quote → payment → shipment) and `tests/smoke` against the live stack.

## Should fix

- [ ] Legal pages are fetched client-side (static HTML only says "Loading…"). Snapshot the *published* legal pages at build time, like `scripts/snapshot-catalog.mjs`, **after** legal review so unreviewed drafts are not baked into HTML.
- [ ] `/.well-known/security.txt` once the security mailbox exists.
- [ ] Turnstile keys created and set per environment (code, CSP and secret are in place; steps in [bugfixes/BUG-002.md](bugfixes/BUG-002.md)). Sign-up is not covered (Cognito).
- [ ] Cookie/analytics consent banner before enabling `NEXT_PUBLIC_ANALYTICS_ENABLED`.
- [ ] `/pricing/` is a client-side redirect stub (static hosting cannot 301). Optionally add a CloudFront redirect.
- [ ] Hero photo (`NEXT_PUBLIC_HERO_IMAGE`) and licensed imagery.
- [ ] Customs/restriction rules (`RULES_TO_REVIEW.md`) reviewed by a qualified person.
- [ ] Uptime monitoring/status page and a rehearsed rollback.

## Done in code

- [x] **Carrier rate cards**: FedEx International Priority and India Post (RootsLocker Economy) are `VALIDATED` in `shared/src/data/rate-card.json` for all 28 destinations; DHL is hidden in production by design. Renewals are listed under Blockers.
- [x] `payment_provider = "RAZORPAY"` and `cognito_email_via_ses = true` in dev, staging and production `terraform.tfvars`.
- [x] Plans & Pricing shows all-in prices (postage + handling + forwarding fee) at the top of the page and in the rate table.
- [x] `/dev-login/` page is removed from the published artifact by `scripts/deploy-frontend.sh` (it was already inert outside local builds).
