# Production deployment checklist

Tick each box in order. It builds on [deployment.md](deployment.md) and [go-live-gaps.md](go-live-gaps.md) and adds what changed since: the contracted rate cards, GST invoices, the item-check data and the deploy pipeline. Items marked **(you)** need a person with the right access; nothing here can be done from a CI job.

## 0. Decide first

- [ ] A named person owns the go-live and can approve the production step in GitHub.
- [ ] A date and a quiet hour are chosen; the previous release (commit) is noted for rollback.
- [ ] Production AWS account is separate from dev/staging (recommended). Its account id: ______

## 1. AWS foundation (production account) **(you)**

- [x] A Route 53 **public** hosted zone for the domain exists in the account the environment deploys to (`aws route53 list-hosted-zones-by-name --dns-name rootslocker.com`). If not, create it with the bootstrap (`-var 'hosted_zone_names=["rootslocker.com"]'`; the variable takes a list, so several zones can be created in one apply), then delegate each domain's name servers to its zone at the registrar. If the domain is currently served by a zone in another account, plan the DNS cutover (lower TTLs, copy records) before switching name servers.
- [x] Bootstrap applied in the production account: `cd infrastructure/bootstrap && terraform init && terraform apply -var 'environments=["production"]'`.
- [ ] The production deploy role trusts **both** GitHub subject formats (plain and with owner/repository IDs). Check: `aws iam get-role --role-name rootslocker-github-deploy-production --query Role.AssumeRolePolicyDocument` lists `repo:cloudnadi/rootslocker:environment:production` **and** `repo:cloudnadi@311065292/rootslocker@1390082824:environment:production`.
- [x] The bootstrap's own state is **not** only a local file. Right after the first apply, move it into the state bucket (`backend.tf.example` → `backend.tf`, `terraform init -migrate-state`; steps in [terraform-state.md](terraform-state.md)).
- [x] State bucket versioning is on; state is locked with an S3 lock file (`use_lockfile`), so no lock table is needed.
- [x] `infrastructure/envs/production/terraform.tfvars`: domains, sender address, alarm e-mails, `admin_allowed_cidrs`, `cognito_threat_protection`, `payment_provider`.
- [x] `mail_domain` is not already an SES identity in the **same AWS account** (an identity and its `bounce.<domain>` records can be owned by only one stack). Staging uses `staging.rootslocker.com`; production in its own account can use `rootslocker.com`, but check that no other stack in that account or hosted zone already creates `bounce.rootslocker.com`.
- [x] `terraform plan` run against production by a person; it creates only what you expect (nothing destroyed).

## 2. GitHub setup **(you)**

- [ ] Environment `production` exists. Required reviewers need a GitHub plan that supports them; without one, the gate is the manual "Run workflow" trigger of the Deploy workflow.
- [ ] Production variables set: `AWS_DEPLOY_ROLE_ARN` (production role), `TF_BACKEND_HCL`, `TF_VARS`.
- [x] `scripts/check-backend-hcl.sh` passes for production (the pipeline runs it first): `TF_BACKEND_HCL` uses `use_lockfile = "true"` and no `dynamodb_table` (the workflows pin Terraform 1.11.4). Same bucket, region and key style as dev.
- [x] The state key for production is its own (`rootslocker/production/terraform.tfstate`), not dev's.
- [x] If Terraform reports a state checksum mismatch, run `scripts/tf-state-doctor.sh production` and follow [terraform-state.md](terraform-state.md); never delete the state.
- [x] `*-plan` environments exist for `production` only if you want plan runs there.
- [ ] `DEPLOY_ENABLED=true` is set (repository variable).

## 3. Before the pipeline runs

- [ ] CI is green on the commit being released (lint, type check, unit, integration, e2e, security scan).
- [ ] Staging deployed this exact commit and its **smoke tests passed** (the pipeline no longer deploys dev).
- [ ] Staging walkthrough done by a person: sign-up, locker, shopping request, quotation, payment, shipment, invoice download, contact and quote forms.
- [ ] Dev-only pages are absent in the published artifact (`/dev-login/` is removed by `scripts/deploy-frontend.sh`).
- [ ] Production frontend is built with `NEXT_PUBLIC_STAGE=production` (so it is indexable); `NEXT_PUBLIC_CONTACT_EMAIL` and the hero image are set if used.

## 4. Business data in Admin → Configuration (after the first deploy)

Nothing from dev or staging is copied; production starts empty.

- [x] **Warehouse address** (not the placeholder), hub phone, WhatsApp number.
- [x] **Business and legal details**: legal name, registered address, grievance officer, jurisdiction.
- [ ] **GST** (needed for invoices): GSTIN, state code, SAC codes, rates, export treatment, LUT reference, bank/declaration text. Saving valid GST details issues every waiting invoice at once.
- [x] **Enquiry alert e-mails** set (also used for the "invoices pending" and "missing photos" alerts).
- [x] **Fees**: Personal Shopper %, minimum, forwarding fee (confirm ₹299 vs ₹499), handling fee 10% / minimum ₹350, storage policy confirmed (free days and daily charge).
- [x] **Exchange rates**: auto-update on, margin and hold threshold agreed; run "Update rates now" once.
- [ ] **Couriers** list and **service availability** reviewed.
- [ ] **Payments**: Razorpay live keys and webhook configured and `payment_provider = "RAZORPAY"` (see payments.md), or MANUAL agreed with finance. One real small payment tested and refunded.
- [ ] **Legal pages** reviewed by a lawyer and saved under Content (the site otherwise shows drafts); "Last updated" dates set.

## 4b. DNSSEC (optional, after launch)

- [ ] Decided: sign the production zone with DNSSEC or not. If yes, follow [dns.md](dns.md#dnssec-optional-production-first): enable signing, verify it, publish the DS record at the registrar, verify validation, add the CloudWatch alarm. Never publish the DS record before the zone signs correctly, and remove it before moving DNS providers or turning signing off.

## 5. Shipping rate data

- [ ] FedEx International Priority and India Post International Parcel are **VALIDATED** in `shared/src/data/rate-card.json` (confirmed 11 Nov 2026). DHL benchmark and India Post EMS are unvalidated and are hidden in production, as intended.
- [ ] **The FedEx card is valid 11 Nov to 31 Dec 2026.** After that the calculator falls back to the DHL benchmark (hidden in production, so "quote required"). Load the 2027 card before 31 Dec; set a calendar reminder for early December.
- [ ] On production, open `/plans-pricing/` and `/shipping-calculator/`: Express shows FedEx ("Based on our current rates"), Economy shows India Post ("Public benchmark") from 5 kg, and weights outside the cards say "quote required" with a working link to the quote form.
- [ ] Confirm with FedEx: whether GST is included in the card (fuel is included), and the US Western Region zone.
- [ ] A few derived India Post kilos spot-checked in the India Post calculator (done once; repeat if India Post changes rates).
- [ ] Economy transit shown as 3–7 business days everywhere (decided 11 Nov 2026).
- [ ] `npm run rates:validate` passes.

## 6. Item-check ("Can I ship this?") data

- [ ] Run the battery split on production data from your machine (dry run first): `npm run ship-check:batteries`, then `npm run ship-check:batteries -- --apply`.
- [ ] Country import rules for devices and power banks verified by someone qualified (they still say "needs check").
- [ ] Customs/restriction rules (`RULES_TO_REVIEW.md`) reviewed.
- [ ] Spot-check on production: "power bank" → cannot ship; "laptop" → allowed with limits; spices to Japan → needs a check; same answer on the item-check page and in the shopping list.

## 7. Content and catalogue

- [ ] Gift hampers added in Admin → Products (real products, prices, photos); the Gift Hampers page shows them.
- [ ] Shop pages published after adding products (run **Publish shop and Can I ship pages**, or deploy).
- [ ] FAQ and policy text read once on production.

## 8. People and access **(you)**

- [x] First Super Admin created with the AWS CLI (deployment.md section 5), MFA enrolled; other staff invited from Admin → Staff with least-privilege roles.
- [x] `SUPER_ADMIN` held by as few people as possible.
- [x] No test or personal accounts left on production. The `test-data:clear` script refuses to run in production by design: remove any test data by hand, with a person checking each record.
- [ ] Admin access restricted by `admin_allowed_cidrs`.

## 9. E-mail and monitoring

- [x] **SES production access** granted and the domain DKIM-verified; then set `cognito_email_via_ses = true` and apply again (sign-up codes and resets depend on it).
- [ ] A test sign-up, password reset, contact enquiry and quote request each arrive.
- [ ] Alarm e-mail subscriptions confirmed (click the SNS confirmation).
- [ ] A monitored `security@` mailbox exists; `/.well-known/security.txt` added.
- [ ] Uptime monitor on the web and API URLs.
- [ ] CAPTCHA/Turnstile and a cookie-consent banner decided (before enabling analytics).

## 10. The release

- [ ] Staging finished green (the push to `main` deployed it).
- [ ] Actions → Deploy → Run workflow on `main` or the release tag, target `production`, confirmation `production`. Watch: Terraform apply (read the plan lines for any destroy), frontend sync, smoke tests.
- [ ] If Terraform reports a **state checksum mismatch** (only a backend that still sets `dynamodb_table` can), do not delete anything: remove `dynamodb_table` and use `use_lockfile`, after checking the latest state version is correct.
- [ ] Smoke tests pass against production.

## 11. Right after the release (first hour)

- [x] Home, `/plans-pricing/`, `/shipping-calculator/`, `/can-i-ship-this/`, `/gift-hampers/`, `/contact/` load at desktop and 390 px width, with no horizontal scroll.
- [ ] Sign up a fresh real account, add a shopping-list item, request a quote while signed in (name and e-mail prefilled, phone needs a country code).
- [ ] A small real payment completes, the receipt downloads and the **GST invoice** is issued (the button is enabled). If GST is not set up, the button is disabled with the reason and you received an alert e-mail.
- [x] If any payments were made before GST was set up: `npm run invoices:backfill`, then with `-- --apply`.
- [ ] Alarms are quiet; check the CloudWatch dashboards and the Lambda error rate.
- [ ] Search engines can index the site (`robots.txt` is not `Disallow: /`).

## Rollback

- Frontend: re-run `scripts/deploy-frontend.sh production` from the previous commit.
- Backend and infrastructure: run the Deploy workflow on the previous commit (`workflow_dispatch`) and approve production again.
- Data: DynamoDB point-in-time recovery (35 days) restores to a new table; the state bucket is versioned.
- Never `terraform destroy` the bootstrap resources: they hold the state of every environment.

## Notes from the dev deployment (so production avoids them)

- "Email identity … already exists" / "record set … already exists" on staging: two stacks in one account used the same `mail_domain`. Give each environment in an account its own mail domain; adopt any record that already belongs to the stack with `terraform import` rather than creating it again.

- "Not authorized to perform sts:AssumeRoleWithWebIdentity": GitHub put the owner and repository IDs into the token subject; the role must trust that form (done in the bootstrap Terraform).
- "Unsupported argument use_lockfile": Terraform older than 1.11; the workflows now pin 1.11.4 and the backend files use `use_lockfile`.
- "state data in S3 does not have the expected content": a leftover DynamoDB checksum from the old lock-table setup; drop `dynamodb_table` from the backend settings.
- Lost bootstrap state: import the existing resources (never recreate them) and keep the bootstrap state in the bucket from then on.
