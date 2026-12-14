# Security

## Controls

| Area | Implementation |
| --- | --- |
| Authentication | Amazon Cognito, SRP (password never sent), e-mail verification, sign-up through our API with Cognito self sign-up off (no answer reveals whether an e-mail is registered: BUG-012), 12+ char complex passwords, optional TOTP MFA for customers, **mandatory MFA for admins**, separate admin user pool without self sign-up, token revocation, short-lived ID tokens (60 min), admin refresh tokens 1 day |
| Token validation | API Gateway **Lambda authorizer** (`backend/src/handlers/authorizer.ts`): verifies the Cognito **access** token (signature, issuer, expiry, `client_id`) and calls Cognito `GetUser`, so tokens revoked by sign-out get 401 (max delay = authorizer cache TTL, default 30 s). ID tokens are rejected (they cannot be revoked) unless `authorizer_accept_id_tokens` is set during a rollout. Lambdas pin the issuer and reject admin identities on the customer API |
| Authorization | RBAC per admin route (`requirePermission`), tenant isolation in every customer service (`getOwned` → 404 for others' records), internal fields stripped from customer views, internal ticket notes never returned |
| Edge | CloudFront (HTTPS only, TLS 1.2+), WAF managed rule groups, per-IP rate limits, stricter contact-form limit, optional admin IP allow-list; API only reachable through CloudFront (origin-verify secret) |
| Rate limiting & bot check | WAF per-IP rate rules (429) on `/public/*`, with tighter ones for the classifier and the contact/quote forms; API Gateway route throttling on those routes; exact per-IP limits in the API (5 form submissions per 5 min); Turnstile bot check and honeypot on the public forms; reserved concurrency for the public API in production. See [bugfixes/BUG-002.md](bugfixes/BUG-002.md) |
| Input validation | zod schemas on every mutating route, length limits, control-character rejection, http(s)-only URLs, 256 KB body limit, JSON content-type enforced |
| Output encoding | React escaping; admin-managed content rendered by a restricted markdown renderer that emits React elements (no raw HTML); JSON-LD `<` escaped; API responses `application/json` + `nosniff` |
| CSRF | Not applicable: no cookies; tokens sent in the `Authorization` header; CORS restricted to the site origin |
| Headers | HSTS (preload), CSP, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, Referrer-Policy, Permissions-Policy, `Cache-Control: no-store` on API |
| Files | Private buckets, public access blocked, TLS-only bucket policies, SSE-KMS, 5-minute pre-signed URLs, content-type/size allow-list, per-customer key prefixes validated server-side |
| Customer uploads | Presigned PUT pinned to the declared type and exact size (SVG and other types refused); the file's real first bytes (magic numbers) are checked by `POST /me/uploads/verify`, by the `upload-verifier` Lambda on every new object under `customers/`, and again before an upload can be attached to a request; a file that is not what it claims is deleted. Customer uploads are served as `Content-Disposition: attachment` with the verified type. See [bugfixes/BUG-003.md](bugfixes/BUG-003.md) |
| Identity documents | Optional government-ID profile verification. The full ID number is never stored (format-checked, then masked to the last 4 characters); for Aadhaar only the last 4 digits are collected and customers are asked for a masked Aadhaar. Files sit under `customers/identity/<userId>/` (magic-number checked like every customer upload), are visible only to staff with `identity:review` (Super Admin, Operations, Support) through 2-minute links, and every view is audited. Documents are deleted as soon as staff approve or reject them (or the customer withdraws), leaving only the masked record, and a lifecycle rule expires their old versions after 1 day instead of 90. The customer's name is locked while an ID is pending or verified |
| Data at rest | KMS CMK (rotation on) for DynamoDB, uploads, logs, SNS, Secrets Manager; PITR on DynamoDB |
| Secrets | Secrets Manager / Lambda env encrypted with KMS; nothing in Git; GitHub → AWS via OIDC (no stored keys) |
| Payments | No card data ever touches RootsLocker; provider abstraction; MVP manual provider; explicit approval with amount/currency verification |
| Logging | Structured JSON; secrets redacted by key; e-mails and phone numbers masked; no request bodies/tokens in API access logs |
| Audit | Every sensitive action (status changes, quotations, payments, refunds, suspensions, config, content, catalog) written with actor, IP, before/after diff |
| Least privilege | Separate IAM role per Lambda, scoped to table/indexes, bucket prefix actions, SES `FromAddress` condition |
| Content-Security-Policy | CloudFront header (default-src 'self', fixed script hosts, frame-ancestors none) plus a per-page script-hash policy in a `<meta>` tag, so inline scripts that are not part of the page are blocked. Contributors do not manage hashes (the build computes them); an inline script created at runtime, or a new script host, needs a code change: add the host to `SCRIPT_SRC_HOSTS` in `frontend/scripts/csp-lib.mjs` and to the header in `infrastructure/modules/cdn/main.tf` |
| Supply chain | `npm audit` (prod deps, high+), gitleaks, Trivy IaC scan, Dependabot (no CodeQL: code scanning needs a GitHub plan this repository does not have) |
| Environments | Local-dev auth is compile/run-time guarded (`STAGE` must be `local`/`test`; Lambdas crash if `AUTH_MODE` is set); frontend defaults to Cognito/production settings |

### Admin portal visibility
Instead of a WAF IP allow-list (an extra WAF rule and its cost), the admin portal can sit behind a hidden entry path (`admin_entry_path`, CloudFront Function in `infrastructure/modules/cdn`). Without the entry cookie, `/admin` and `/admin/*` return 404 with `X-Robots-Tag: noindex`, and `robots.txt` no longer names `/admin/`, so crawlers and casual scanners do not find it. This hides the portal; it does not secure it. Security still rests on Cognito sign-in with MFA for staff, the admin JWT authorizer on every `/admin/*` API route and role checks. The cookie value is random per environment (generated by Terraform), `HttpOnly`, `Secure`, `SameSite=Lax` and scoped to `/admin`. The front-end bundles under `/_next/` are public as before and contain no data.

## OWASP Top 10 (2021) mapping

| Risk | Mitigation |
| --- | --- |
| A01 Broken access control | Two pools + two authorizers; per-route permissions; ownership checks returning 404; tests in `tests/integration/authorization.test.ts` and `backend/src/__tests__/api.test.ts` |
| A02 Cryptographic failures | TLS everywhere, KMS encryption, no custom crypto, timing-safe secret comparison |
| A03 Injection | DynamoDB expression attribute values only; zod validation; no HTML rendering of user content |
| A04 Insecure design | Server-side state machines; explicit approval; amount/currency re-verification; optimistic locking |
| A05 Security misconfiguration | Terraform-only infrastructure, Trivy scan, public access blocks, security headers |
| A06 Vulnerable components | Dependabot, `npm audit` |
| A07 Identification & authentication failures | Cognito policies, MFA, user-existence errors suppressed, advanced security (prod) |
| A08 Software & data integrity | CI gates, OIDC deploy roles scoped per GitHub environment, manual production trigger (workflow_dispatch on `main`) |
| A09 Logging & monitoring failures | Audit log, structured logs, alarms → SNS |
| A10 SSRF | The backend never fetches customer-supplied URLs (product links are stored and displayed only, `rel="noopener noreferrer nofollow"`) |

## Reporting

Report vulnerabilities privately to rootslocker@gmail.com.
