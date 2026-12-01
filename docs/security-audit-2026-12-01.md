# Security audit — 1 December 2026

Scope: the whole repository (backend, frontend, shared, infrastructure, CI) at `develop` `aa181fa`, its full git history
(212 commits), and the live staging site (`stg.rootslocker.com`, `api.stg.rootslocker.com`). Production was only read
(response headers). Security testing was done on staging only.

Method: secret scanners over the files and every commit, route-by-route review of the three API routers, the
services they call and the Terraform modules, and live probes (exposed files, forged tokens, CORS, headers, error
responses).

An audit lowers risk; it cannot prove there are no vulnerabilities. Keep the scheduled checks (CI `npm audit`, the QA
security cases) running.

## Summary

| # | Area | Finding | Severity | Status |
|---|------|---------|----------|--------|
| F1 | Secrets | Missing `ORIGIN_VERIFY_SECRET` in AWS would fall back to a public key and switch the CloudFront check off | Medium (latent) | **Fixed** |
| F2 | Dependencies | `cross-spawn` 7.0.6 (dev tooling, via ESLint): critical command-injection advisory, Windows only | Low in practice | **Fixed** (7.1.2) |
| F3 | Dependencies | 20+ packages behind on patch/minor versions | Low | **Fixed** (lockfile updated within the existing ranges) |
| F4 | Infrastructure | GitHub deploy role can create `rootslocker-*` IAM roles with any policy, i.e. become account admin | Medium | **Prepared**, staged rollout below |
| F5 | Email | DMARC is `p=none` with no reporting: anyone can send email that claims to be from `@rootslocker.com` | Medium | **Step 1 prepared** (reports); steps 2-3 later |
| F6 | Auth | Cognito threat protection (compromised-credential and adaptive sign-in checks) is off | Low | Recommendation (paid tier) |
| F10 | Storage | API could not delete Personal Shopper uploads (`shopping/`): "Remove" and rejected-file clean-up would fail in AWS | Low (functional) | **Fixed** |
| F7 | Input | Product-page fetcher: DNS rebinding window between the address check and the request | Low | Recommendation |
| F8 | Headers | Header CSP keeps `'unsafe-inline'` for scripts | Informational | Already offset |
| F9 | Supply chain | Google Tag Manager can load any script in production pages | Informational | Accepted (marketing) |

Everything else in the five areas below was checked and is already sound; the evidence is listed so it can be re-checked.

## 1. Secrets and environment

**Checked**
- Git history, every commit: patterns for AWS keys, Anthropic/OpenAI keys, Razorpay keys, private keys, GitHub/Slack
  tokens, Google API keys, Turnstile secrets, SendGrid keys, and assignments of `password`/`secret`/`token`/`api_key`.
  Only placeholders (`rzp_test_PLACEHOLDER`) and test fixtures (the RFC example TOTP secret `JBSWY3DPEHPK3PXP`,
  test passwords) were found. No `.env`, key, state or credentials file was ever committed.
- `detect-secrets` over the current files: only false positives (i18n labels such as "Password", docs with `xxx`).
- Real secrets (Razorpay, Anthropic) live in AWS Secrets Manager; Lambdas read them at run time. CI deploys with
  GitHub OIDC (no stored AWS keys), and the trust policy pins the repository by its immutable owner/repo IDs and the
  GitHub environment.
- The browser bundle only contains public values (`NEXT_PUBLIC_*`: API URL, Cognito pool and client IDs, Turnstile
  *site* key). No source maps are published.
- Exposed files: `/.env`, `/.git/*`, `package.json`, configs, source maps, backups and `terraform.tfstate` all return 404
  on staging (web and API).
- The local-development sign-in (unsigned `local-dev.` tokens) is refused by the staging API (401); the backend only
  allows it when `STAGE` is `local`/`test` and crashes in Lambda if `AUTH_MODE` is set.

**F1 — fixed.** `ORIGIN_VERIFY_SECRET` is the header CloudFront adds so the API can refuse requests that bypass
CloudFront and WAF, and is also the HMAC key for hashed IPs (rate limits) and sign-up codes. Four places fell back to the
fixed string `local-dev-only` when it was unset, and the origin check turned itself off. Terraform always sets it, so
this was not exploitable today, but a missing variable after a refactor would have silently disabled WAF protection and
made the HMAC keys public. Now `backend/src/lib/server-secret.ts` fails closed in Lambda (the request errors) and keeps
the fallback only for local runs. Tests: `backend/src/__tests__/server-secret.test.ts`.

## 2. Authentication and access control

**Checked**
- **Admin routes:** all 101 `/admin/*` API routes require a named permission (`can(...)`), on top of the admin-pool
  Lambda authorizer. Roles map to permissions in `shared/src/rbac.ts` (SUPER_ADMIN, OPERATIONS, SHOPPING_AGENT,
  FINANCE, CONTENT_MANAGER, SUPPORT). The admin portal pages are hidden behind a secret entry path (others get a 404),
  and the admin pool requires MFA. An admin identity cannot use the customer API.
- **Customer routes:** every route with an ID passes the signed-in user and the service loads the record with
  `getOwned` (or checks `userId`), so one customer cannot read or change another's data (21 routes checked one by one).
- **Tokens:** separate customer and admin Cognito pools, SRP only (no password auth flow), 30-minute tokens, revocation
  on, 1-day admin refresh tokens, issuer and token type pinned in the backend.
- **Passwords:** never stored by RootsLocker. Cognito hashes them (SRP); policy is 12+ characters with upper, lower,
  number and symbol. Sign-up never reveals whether an email is registered (BUG-012).

**F4 — recommendation.** `infrastructure/bootstrap/main.tf` gives the deploy role `iam:*Role*` and `iam:PassRole` on
`rootslocker-*` roles. Someone who can run the deploy workflow could create a `rootslocker-x` role with an
administrator policy and use it. Fix: create a permissions boundary policy, require it on `iam:CreateRole` /
`iam:PutRolePolicy` / `iam:AttachRolePolicy` (condition `iam:PermissionsBoundary`), and set
`permissions_boundary` on every role the modules create. Also protect the `staging`/`production` GitHub
environments with required reviewers. This changes the bootstrap stack, which the account owner applies by hand.

**F6 — recommendation.** `cognito_threat_protection` is off in every environment (it needs the Cognito Plus tier).
Turning it on for production adds compromised-password checks and adaptive blocking of suspicious sign-ins. Cognito's
built-in throttling and lockout still apply without it.

## 3. Input and API protection

**Checked**
- **Validation:** every service function that takes request input validates it with zod (three that do not, delegate
  to one that does). Request bodies are capped at 256 KB; malformed JSON is a clean 400.
- **XSS:** React escapes all rendered text. The three `dangerouslySetInnerHTML` uses are build-time constants (JSON-LD
  with `<` escaped, the GTM loader with a validated `GTM-` ID, a static redirect). The CMS Markdown renderer builds
  React elements and only allows `http(s)://` and `/` links. Customer and admin links (`productUrl`, rule sources) must
  be `http(s)`. Emails are plain text. Customer uploads are type-checked by their bytes and served as downloads.
- **Rate limiting:** WAF per-IP limit, stricter WAF limits on contact, quote requests, sign-up and the ship-check
  classifier, AWS managed rule sets (common, known bad inputs, IP reputation), plus app-level limits on sign-up,
  verify, tracking and the classifier. Cognito throttles sign-in.
- **Endpoints:** public routes are read-only or protected by captcha (fail closed, single use), honeypots and limits.
  The Razorpay webhook and checkout callback verify HMAC signatures in constant time.
- **SSRF:** the product-page fetcher only allows `https`, no IP literals, ports or credentials, refuses private,
  loopback, link-local and reserved addresses, re-checks every redirect, and caps size and time.

**F7 — recommendation.** The fetcher resolves the host, checks the addresses, then lets `fetch` resolve it again; a
hostile DNS server could answer differently the second time (DNS rebinding). Impact is limited (Lambda has no
instance-metadata endpoint and no VPC), so this is low. Fix: pass an undici `Agent` whose `connect.lookup` checks the
address actually connected to.

## 4. Configuration and headers

**Checked (live)**
- **CORS:** the API answers preflights only for the site's own origin (`https://stg.rootslocker.com` on staging); other
  origins get no `Access-Control-Allow-Origin`. The upload bucket allows only the site origins, `PUT`/`GET`.
- **Website headers:** HSTS (2 years, preload), CSP with `frame-ancestors 'none'`, `object-src 'none'`, `base-uri`,
  `form-action`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`. Same on production.
- **API headers:** `default-src 'none'` CSP, `no-store`, `no-referrer`, HSTS, `nosniff`. No `X-Powered-By`.
- **Debug:** no debug mode exists in the deployed stack. Unknown errors return a generic 500 without stack traces;
  internals are only logged. The Next.js site is a static export (no server).

**F8 — informational.** The CloudFront CSP header still allows `'unsafe-inline'` scripts, but all 94 pages also carry a
hash-based CSP `<meta>` tag (`frontend/scripts/add-csp-hashes.mjs`). Browsers enforce both, so inline scripts that are
not hashed are blocked everywhere. Removing `'unsafe-inline'` from the header too would be tidier but needs the
hashes in the header (per page), so it is left as is.

**F9 — informational.** GTM (`GTM-T3N5Z7PN`) can add any script to production pages, so the GTM account is part of the
site's security. Keep it to a few users with 2-step verification, and avoid custom HTML tags.

## 5. Database and dependencies

**Checked**
- **DynamoDB:** no network endpoint or password; access only through IAM. Each Lambda gets just the actions it needs
  (`GetItem`/`Query`, plus writes only where needed; no `Scan`). KMS encryption, point-in-time recovery, deletion
  protection in production.
- **S3:** public access blocked, TLS-only bucket policy, KMS encryption, presigned URLs that expire in 5 minutes.
- **Dependencies:** production dependencies have no known vulnerabilities.

**F2, F3 — fixed.** `npm audit fix` and `npm update` moved `cross-spawn` to 7.1.2 and brought the AWS SDK (3.1182),
the Anthropic SDK (1.15), vitest, eslint, typescript-eslint, postcss, autoprefixer and @types/react to their latest
versions within the existing ranges. Only `package-lock.json` changed. Not upgraded on purpose (major versions with
breaking changes, to plan separately): Tailwind 4, TypeScript 7, @types/node 26 (Node 22 is the runtime).

**Unused packages and files:** none. `depcheck` flagged `axe-core` (loaded with `require.resolve` by the accessibility
test), `vite` (pinned at the root to keep vitest's advisory fix) and `zod` in `tests`: all intentional. The data files
at the repository root (`rate-cards.json`, `rootslocker_seed_rules.json`, `rootslocker_rules_review.csv`,
`RULES_TO_REVIEW.md`) are used by code or docs and are not served by the website.

## Email spoofing

**F5 — recommendation.** `_dmarc.rootslocker.com` is `v=DMARC1; p=none;` with no `rua`. Receivers are told to deliver
mail that fails SPF/DKIM anyway, so phishing that claims to come from `@rootslocker.com` is not stopped, and nobody
is told it is happening. Steps: add `rua=mailto:<reports address>` and watch the reports for two to four weeks; check
that Google Workspace and SES both pass DKIM/SPF alignment; then move to `p=quarantine`, and later `p=reject`. The record
is in `infrastructure/dns/records.auto.tfvars`.

## Also noted

- `security.txt` lists a Gmail address as the security contact; a domain address (e.g. `security@rootslocker.com`)
  looks more trustworthy and survives staff changes.
- QA passwords used in the November audit should be rotated once QA is finished (already planned).

## F4 rollout: deploy-role permissions boundary

Prepared in `infrastructure/bootstrap/main.tf`, `infrastructure/modules/lambda`, `infrastructure/stack` and
`infrastructure/envs/*`. Both switches default to off, so merging changes nothing until these steps are run, in order.
Each step is safe on its own; do not skip ahead (step 3 before step 2 would make the next deploy fail).

1. **Create the boundary.** In `infrastructure/bootstrap` (with the account owner's credentials): `terraform plan`,
   check it only adds `aws_iam_policy.workload_boundary` (and the new output), then `terraform apply`.
2. **Put the boundary on the Lambda roles.** Add `use_permissions_boundary = true` to
   `infrastructure/envs/staging/terraform.tfvars` and deploy staging; check the plan shows only
   `permissions_boundary` added to the `rootslocker-staging-*` roles, and run a quick smoke test (sign in, open the
   calculator, upload a file). Then the same for production (and dev, if used).
3. **Restrict the deploy role.** In `infrastructure/bootstrap`, set `enforce_permissions_boundary = true` (tfvars or
   `-var`), plan (only `aws_iam_role_policy.deploy_iam` changes), apply. Then run one deploy of staging to confirm it
   still succeeds.

After step 3 the deploy role can only create or change roles that carry the boundary, cannot remove it, can pass roles
only to Lambda, and cannot change the deploy roles or the AWS Config role. The boundary allows only the services the
functions use (logs, DynamoDB items, S3 objects, KMS data keys, SES send, SQS, Cognito user admin, X-Ray, and
`rootslocker-*` secrets), and no IAM or STS, so no role it creates can lead to account admin.

Also recommended (GitHub settings, not Terraform): required reviewers on the `staging` and `production` environments,
so a deploy cannot run without a second person.

Rollback: set `enforce_permissions_boundary = false` and apply the bootstrap stack (restores the previous policy).

## F5 steps: DMARC

1. **Now (prepared):** `infrastructure/dns/records.auto.tfvars` adds `rua=mailto:dmarc-reports@rootslocker.com` and
   keeps `p=none`, so delivery does not change. Create that mailbox or a Google Workspace alias/group first, then
   `terraform plan` / `apply` in `infrastructure/dns`. Reports arrive daily as zipped XML; a free DMARC report viewer
   makes them readable.
2. **After 2-4 weeks:** when the reports show only Google Workspace and Amazon SES, both passing DKIM or SPF alignment,
   change to `p=quarantine; pct=25`, then `pct=100` a week later.
3. **Then:** `p=reject`.

If a legitimate sender shows up failing (for example a newsletter or invoicing tool), set up DKIM for it before step 2.
