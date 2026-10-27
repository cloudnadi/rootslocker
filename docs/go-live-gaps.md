# Go-live gap checklist

Findings from a pre-launch review of `https://dev.rootslocker.com` and the source code.
Complements the [go-live checklist](deployment.md#go-live-checklist). Tick items as they are done.

## Blockers

- [ ] **Carrier rate cards** entered (Admin → Configuration). Dev currently returns empty rate cards for India Post, DHL, FedEx, UPS.
- [ ] **Storage policy** confirmed (`storagePolicyConfirmed` is `false`; currently 45 free days, ₹20/day).
- [ ] **Warehouse address** set (code uses `ADDRESS TO BE CONFIGURED` until then).
- [ ] **Legal pages** reviewed by a lawyer and saved under Content; business details and grievance officer filled in.
- [ ] **Real contact details**: `NEXT_PUBLIC_CONTACT_EMAIL`, a monitored `security@` mailbox, confirm the WhatsApp number in config, enquiry alert recipients.
- [ ] **Payments**: Razorpay keys + webhook (`payment_provider = "RAZORPAY"`), or sign off on a `MANUAL` launch. Razorpay is INR-only by default.
- [ ] **SES** production access + DKIM, then `cognito_email_via_ses = true` (sign-up codes and resets depend on it).
- [ ] **Production environment**: `terraform.tfvars`, `admin_allowed_cidrs`, alarm emails confirmed, admin MFA enrolled, `cognito_threat_protection`, `terraform plan` against the AWS provider.
- [ ] Production frontend built with `NEXT_PUBLIC_STAGE=production` (dev serves `Disallow: /` and `noindex` by design).
- [ ] Exchange-rate auto-update enabled and run once (dev rates are rounded, static-looking values).
- [ ] Staging walkthrough (sign-up → locker → quote → payment → shipment) and `tests/smoke` against the live stack.

## Should fix

- [ ] Legal pages are fetched client-side (static HTML only says "Loading…"). Snapshot the *published* legal pages at build time, like `scripts/snapshot-catalog.mjs`, **after** legal review so unreviewed drafts are not baked into HTML.
- [ ] `/.well-known/security.txt` once the security mailbox exists.
- [ ] CAPTCHA/Turnstile on contact, quote-request and sign-up (honeypot fields and WAF rate limits already exist). Needs CSP allowance for the provider.
- [ ] Cookie/analytics consent banner before enabling `NEXT_PUBLIC_ANALYTICS_ENABLED`.
- [ ] `/pricing/` is a client-side redirect stub (static hosting cannot 301). Optionally add a CloudFront redirect.
- [ ] Hero photo (`NEXT_PUBLIC_HERO_IMAGE`) and licensed imagery.
- [ ] Customs/restriction rules (`RULES_TO_REVIEW.md`) reviewed by a qualified person.
- [ ] Uptime monitoring/status page and a rehearsed rollback.

## Done in code

- [x] `/dev-login/` page is removed from the published artifact by `scripts/deploy-frontend.sh` (it was already inert outside local builds).
