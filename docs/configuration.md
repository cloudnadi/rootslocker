# Configuration reference

Where each setting lives and who sets it. Secrets are never committed: real keys go into AWS Secrets Manager or GitHub environment variables.

## 1. Backend (Lambdas and the local API)

Locally these come from `backend/.env.example`; in AWS Terraform sets them (`infrastructure/modules/lambda`).

| Variable | Set by | Purpose |
| --- | --- | --- |
| `STAGE` | local / Terraform | `local`, `test`, `dev`, `staging`, `production`. Selects stores, e-mail sender and guards. |
| `AUTH_MODE` | local only | `local-dev` bypasses Cognito. Ignored unless `STAGE` is `local` or `test`; Lambdas refuse to start if it is set. |
| `PORT`, `WEB_ORIGIN`, `LOCAL_API_URL`, `LOCAL_SIGNING_SECRET`, `LOCAL_UPLOAD_DIR` | local only | Local API server settings. `LOCAL_UPLOAD_DIR` defaults to `.local-data/uploads`. |
| `LOG_LEVEL` | both | Log verbosity. |
| `SERVICE_NAME` | Terraform | Service name in logs. |
| `TABLE_NAME` | Terraform | DynamoDB table. |
| `UPLOADS_BUCKET` | Terraform | Private bucket for customer uploads (pre-signed URLs only). |
| `EMAIL_FROM`, `SES_CONFIGURATION_SET` | Terraform | Sender address and SES configuration set. The From name is "RootsLocker" in production and "RootsLocker STAGING" (etc.) elsewhere. |
| `EMAIL_RECIPIENT_ALLOWLIST` | Terraform (`email_recipient_allowlist`) | Non-production only. Comma-separated addresses (`qa@example.com`) and domains (`@rootslocker.com`); when set, the app emails nobody else and logs what it skipped. Empty sends to anyone. Ignored in production. |
| `APP_URL` | Terraform | Public site origin, used in e-mails and links. |
| `ORIGIN_VERIFY_SECRET` | Terraform | Shared secret CloudFront adds to API requests; Lambdas reject requests without it. Also keys the abuse-control hashes. |
| `CUSTOMER_POOL_ISSUER`, `ADMIN_POOL_ISSUER`, `CUSTOMER_CLIENT_ID`, `ADMIN_CLIENT_ID`, `ADMIN_USER_POOL_ID` | Terraform | Cognito pool issuers, app clients and the admin pool used for staff management. |
| `ACCEPT_ID_TOKENS` | Terraform (`authorizer_accept_id_tokens`) | Transition aid: also accept non-revocable ID tokens. Keep `false` except during a rollout ([bugfixes/BUG-001.md](bugfixes/BUG-001.md)). |
| `PAYMENT_PROVIDER`, `RAZORPAY_CURRENCIES`, `PAYMENT_SECRET_ARN` | Terraform | Default provider (`MANUAL` or `RAZORPAY`), currencies charged through Razorpay, secret holding the keys ([payments.md](payments.md)). |
| `WHATSAPP_SECRET_ARN` (or local `WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID`), `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANGUAGE` | Terraform / local | WhatsApp Cloud API credentials and the approved template ([whatsapp.md](whatsapp.md)). Unset = WhatsApp off. |
| `RAZORPAY_API_URL` | local only | Overrides the Razorpay endpoint for local testing. |
| `ANTHROPIC_SECRET_ARN`, `ANTHROPIC_MODEL` | Terraform | HS-code suggestions for the "Can I ship this?" checker. A `PLACEHOLDER` key means every search shows "needs review". |
| `ANTHROPIC_API_KEY`, `HS_CLASSIFIER` | local only | Use a real key locally; `HS_CLASSIFIER=keyword` forces the offline matcher. |
| `TURNSTILE_SECRET_ARN` | Terraform | Cloudflare Turnstile secret for the public forms ([turnstile.md](turnstile.md)). |
| `TURNSTILE_ALLOWED_HOSTNAMES` | optional | Comma-separated hostnames a Turnstile token may come from. Default: the host of `APP_URL`. Production always drops `localhost`/`127.0.0.1`. |
| `SHIP_CHECK_QUEUE_URL` | Terraform | Queue for the ship-check worker. |
| `SHIP_CHECK_IP_LIMIT` | optional | Ship-check requests allowed per IP per 10 minutes (default 20). |
| `FX_API_URL` | optional | Exchange-rate source (default `https://api.frankfurter.dev/v1`). |
| `PRODUCT_PAGES` | local only | `live` reads real shop pages locally; the default is an offline stand-in. |

## 2. Frontend (build-time, `NEXT_PUBLIC_*`)

The site is a static export, so these are baked in at build time. `scripts/deploy-frontend.sh` fills the deployed values from `terraform output`; locally use `frontend/.env.local` (from `.env.example`).

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_STAGE` | `local`, `test`, `dev`, `staging`, `production`. Only `production` is indexable; other stages serve `noindex`. |
| `NEXT_PUBLIC_AUTH_MODE` | `local-dev` or `cognito`. The build throws if `local-dev` is used outside `local` or `test`. |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SITE_URL` | API and site origins. |
| `NEXT_PUBLIC_AWS_REGION`, `NEXT_PUBLIC_CUSTOMER_POOL_ID`, `NEXT_PUBLIC_CUSTOMER_CLIENT_ID`, `NEXT_PUBLIC_ADMIN_POOL_ID`, `NEXT_PUBLIC_ADMIN_CLIENT_ID` | Cognito settings (cognito mode only). |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Public Turnstile key. Empty means no bot check on forms. `deploy-frontend.sh` reads it from `TURNSTILE_SITE_KEY`, else uses the staging/production key from [turnstile.md](turnstile.md). |
| `NEXT_PUBLIC_GTM_ID` | Google Tag Manager container (public). Empty means no tag manager or analytics. `deploy-frontend.sh` reads it from `GTM_ID`, else production uses `GTM-T3N5Z7PN` and other environments none. The loader sets Consent Mode defaults (no ad cookies anywhere; no analytics cookies in the EEA, UK and Switzerland) and skips `/admin/`. A tag in the container from a host other than Google's is blocked until that host is added to the CSP in `infrastructure/modules/cdn/main.tf`. |
| `NEXT_PUBLIC_OPENAI_PIXEL_ID`, `NEXT_PUBLIC_OPENAI_PIXEL_DEBUG` | OpenAI (ChatGPT ads) measurement Pixel id (public) and its `debug` console logging (`true`/`false`). Empty id means no Pixel. `deploy-frontend.sh` reads them from `OPENAI_PIXEL_ID` / `OPENAI_PIXEL_DEBUG`, else production uses `GHogzFSPF4WNAEqHaFRJTW` with debug on and other environments no Pixel. The loader skips `/admin/` and denies consent (no pings, no cookies) for browsers in a European time zone or sending Global Privacy Control. A completed sign-up sends `lead_created` (`type: customer_action`) to the Pixel along with the Google sign-up conversion. |
| `NEXT_PUBLIC_HERO_IMAGE` | Optional licensed hero photo path; empty uses the built-in illustration. |
| `NEXT_PUBLIC_ANALYTICS_ENABLED` | `true` turns on the analytics hook (a provider must also be wired up). |
| `NEXT_PUBLIC_PAYMENT_PROVIDER` | Label shown on the site (default `Razorpay`). |
| `NEXT_PUBLIC_SOCIAL_FACEBOOK`, `_INSTAGRAM`, `_LINKEDIN`, `_YOUTUBE` | Social profile links; unset links are hidden. |

## 3. Terraform (`infrastructure/envs/<env>/terraform.tfvars`)

Defined in `infrastructure/stack/variables.tf` and passed through each environment's `main.tf`.

| Variable | Purpose |
| --- | --- |
| `hosted_zone_name`, `web_domain`, `api_domain`, `mail_domain`, `email_from` | Domains and sender address. The hosted zone must already exist ([dns.md](dns.md)). |
| `www_redirect` (set in `envs/production/main.tf`, default off) | Also serves `www.<web_domain>` on the web distribution and redirects it (301) to `web_domain`, keeping the path and query. Production turns it on (`www.rootslocker.com` → `rootslocker.com`). Do not also add a `www` record in [dns.md](dns.md)'s records file: the cdn module owns it. |
| `alarm_emails` | Recipients of CloudWatch alarm e-mails. |
| `admin_allowed_cidrs` | Optional IP allow-list for `/admin/` API routes; empty means no restriction. |
| `admin_entry_path` | Optional secret path (8–64 letters, digits, `-`, `_`; not starting with `admin`) that unlocks the admin portal in a browser. With it set, `/admin/` answers 404 to anyone who has not opened `https://<web_domain>/<admin_entry_path>/` first. Set it in the `TF_VARS` GitHub variable, never in a committed file. Empty = no gate. See [Admin guide → Opening the admin portal](admin-guide.md#opening-the-admin-portal). |
| `cognito_email_via_ses` | `false` on the first apply; set `true` once the SES identity is verified. |
| `cognito_threat_protection` | Cognito PLUS-plan threat protection (extra cost per active user). |
| `access_token_minutes`, `id_token_minutes` | Cognito token lifetimes (5 to 1440). |
| `authorizer_accept_id_tokens`, `authorizer_cache_ttl_seconds` | Authorizer transition aid and decision cache (0 to 3600 s). |
| `payment_provider`, `razorpay_currencies` | Default provider and Razorpay currencies. |
| `reserved_concurrency` | Optional per-function Lambda concurrency map. New accounts have a low quota; request an increase first. |
| `log_retention_days` | CloudWatch log retention (stack default 90; staging sets its own). |
| `whatsapp_template_name` | Approved WhatsApp template used for status updates. |
| `anthropic_model` | Model used for HS-code suggestions. |
| `extra_tags` | Additional tags on all resources. |

The backend is configured separately in `backend.hcl` (`bucket`, `region`, `use_lockfile = "true"`; no `key`, no `dynamodb_table`), checked by `scripts/check-backend-hcl.sh`. See [terraform-state.md](terraform-state.md).

## 4. Secrets (AWS Secrets Manager)

Created by Terraform per environment under `rootslocker-<env>/`, encrypted with the environment's KMS key. Terraform writes `PLACEHOLDER` values once and never overwrites the real ones.

| Secret | Holds | Notes |
| --- | --- | --- |
| `origin-verify` | Random string | Generated; do not edit. |
| `payment-providers` | `{"razorpay": {"keyId", "keySecret", "webhookSecret"}}` | While any value contains `PLACEHOLDER` the app falls back to `MANUAL` payments. |
| `whatsapp` | `{"accessToken", "phoneNumberId", "appSecret", "verifyToken"}` | Set to enable WhatsApp status updates and promotions ([whatsapp.md](whatsapp.md)). |
| `anthropic` | `{"apiKey": "…"}` | Set to enable HS-code suggestions. |
| `turnstile` | `{"secretKey": "…"}` | Deploy the frontend with the site key first, then set this. |

## 5. GitHub (repository and environment variables)

| Variable | Scope | Purpose |
| --- | --- | --- |
| `DEPLOY_ENABLED` | repository | `true` turns on the Deploy workflow. |
| `AWS_DEPLOY_ROLE_ARN` | each GitHub environment (and `*-plan`) | Role from the bootstrap output, assumed through OIDC. |
| `TF_BACKEND_HCL` | each GitHub environment (and `*-plan`) | Contents of `backend.hcl`. |
| `TF_VARS` | each GitHub environment (and `*-plan`) | Contents of `terraform.tfvars`. |

No AWS access keys are stored in GitHub. No GitHub secrets are needed at all. `scripts/setup-github.sh` sets all of the variables above (dry run by default).

## 6. Script environment

| Variable | Used by | Purpose |
| --- | --- | --- |
| `TURNSTILE_SITE_KEY` | `scripts/deploy-frontend.sh` | Public Turnstile key baked into the build. |
| `GTM_ID` | `scripts/deploy-frontend.sh` | Overrides the Google Tag Manager container baked into the build (e.g. `GTM_ID=GTM-T3N5Z7PN` to check tags on staging). |
| `OPENAI_PIXEL_ID`, `OPENAI_PIXEL_DEBUG` | `scripts/deploy-frontend.sh` | Override the OpenAI Pixel id baked into the build (e.g. `OPENAI_PIXEL_ID=GHogzFSPF4WNAEqHaFRJTW` to check it on staging) and its debug logging (`false` to turn it off). |
| `AWS_REGION` | `tf-state-doctor.sh`, `decommission-environment.sh` | Region (default `ap-south-1`). |
| `TF_STATE_BUCKET`, `TF_LOCK_TABLE` | `tf-state-doctor.sh` | Override the state bucket and lock table (the lock table only matters for a backend that still has `dynamodb_table`). |
| `BACKEND_HCL`, `TF_VARS_FILE` | `decommission-environment.sh` | Use different backend and variable files than the committed ones. |
| `DYNAMODB_ENDPOINT` | integration tests | Run against DynamoDB Local. |

## Emails and environments

Every email the app sends uses one branded layout (`backend/src/lib/email-layout.ts`): an HTML part
built for email clients plus a plain-text part with the same content. The logo is
`frontend/public/brand/rootslocker-logo-email.png`, loaded from the environment's own `APP_URL`.
The transactional emails themselves (sign-up code, welcome, staff invitation and password reset,
customer notifications) are in `backend/src/services/emails.ts`. Customer notification copy can
still be changed in Configuration; a changed welcome text is shown in the same layout.

Staging and production mail are kept apart:

- **Production** sends every email unchanged, from "RootsLocker <no-reply@rootslocker.com>".
- **Any other stage** (staging, dev) sends from "RootsLocker STAGING <no-reply@stg.rootslocker.com>",
  prefixes every subject with `[STAGING]` and puts an "environment" banner at the top of the text
  and HTML parts, so a test email cannot be mistaken for a real one. Links and the logo point at
  that environment's site.
- Setting `email_recipient_allowlist` (staging/dev Terraform variable) limits who a non-production
  environment can email at all, e.g. `["@rootslocker.com", "qa.tester@gmail.com"]`.
- Cognito's own codes (forgot password, changed email address) use the same look via
  `infrastructure/modules/cognito/verification-email.html.tftpl`, with the same subject prefix and
  banner outside production.
