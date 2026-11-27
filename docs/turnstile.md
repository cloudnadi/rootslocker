# Cloudflare Turnstile (bot check on the public forms)

The widgets already exist in Cloudflare. This page records which key belongs where, what the code checks, and the
steps that need a Cloudflare or AWS login (they cannot be done from the repository or CI).

## Keys

| Environment | Site key (public, committed) | Secret (never committed) |
| --- | --- | --- |
| staging | `0x4AAAAAAGE3NMQPxbIe1_ln` | Secrets Manager `rootslocker-staging/turnstile` → `{"secretKey": "…"}` |
| production | `0x4AAAAAAGE3RslvyXpnBY-b` | Secrets Manager `rootslocker-production/turnstile` → `{"secretKey": "…"}` |

- `scripts/deploy-frontend.sh` bakes the site key into the build: `TURNSTILE_SITE_KEY` if set (CI passes the GitHub
  environment variable), otherwise the per-environment default above. Hand-run and CI deploys therefore use the same key.
- Only the `public-api` Lambda can read the secret (`TURNSTILE_SECRET_ARN`). On staging and production, a secret that
  is missing or still the Terraform `PLACEHOLDER` blocks the three public forms with 503 `CAPTCHA_UNAVAILABLE` and logs
  "Turnstile secret is not configured" (BUG-021). Store the real secret before deploying a new environment.
  Locally (`STAGE` local or test) a missing or placeholder secret simply turns the check off.
- Local and E2E builds have no site key and no secret: no widget, no check. To try the widget locally, use Cloudflare's
  published test keys (see Cloudflare's Turnstile documentation), never the real ones.

## What the code checks

| Form | Widget `action` | API route |
| --- | --- | --- |
| Contact (`ContactForm`) and gift hamper (`HamperRequestForm`, posts a contact message) | `contact` | `POST /public/contact` |
| Request a confirmed quote (`QuoteRequestForm`) | `quote_request` | `POST /public/quote-requests` |
| Can I Ship This? (`ShipChecker`) | `ship_check` | `POST /public/ship-check/classify` |

Client (`frontend/src/lib/captcha.tsx`): explicit render with the site key and the form's `action`; the token is sent as
`captchaToken`; the widget is reset after every request (tokens are single-use).

Server (`backend/src/integrations/captcha.ts`, `services/abuse.ts`), all fail closed:
- missing token or longer than 2,048 characters → 400 `CAPTCHA_FAILED`, without calling Cloudflare;
- a token already sent in the last 10 minutes → 400 `CAPTCHA_FAILED`, without calling Cloudflare (a SHA-256 hash of the
  token is counted in the ship-check counters table; Cloudflare refuses duplicates too, but this does not rely on it);
- siteverify with secret, token and client IP, 5-second timeout; provider unreachable → 503 `CAPTCHA_UNAVAILABLE`;
- `success` must be true, `action` must be the route's action, and `hostname` must be in the allow-list;
- allow-list: `TURNSTILE_ALLOWED_HOSTNAMES` (comma-separated) if set, else the host of `APP_URL` (set on every Lambda
  by Terraform: `stg.rootslocker.com` on staging). In production `localhost` and `127.0.0.1` are always removed.

The keys in `CAPTCHA_ACTIONS` (backend) and `CaptchaAction` (frontend) must stay the same.

## Steps that need your Cloudflare and AWS logins (per environment)

Follow Cloudflare's existing-widget flow: do not create new widgets.

1. **Check the widget** in the Cloudflare dashboard (Turnstile → the widget with the site key above): managed mode,
   hostnames include the site (`stg.rootslocker.com` for staging, the production domain for production). Add
   `localhost` only to a development widget, never to production. Keep its clearance level.
2. **Check the secret before storing it**, without printing it. In a terminal (bash):
   ```bash
   read -rs TS_SECRET   # paste the widget's secret key, press Enter (nothing is shown)
   printf 'secret=%s&response=dummy' "$TS_SECRET" | curl -s https://challenges.cloudflare.com/turnstile/v0/siteverify \
     -H 'content-type: application/x-www-form-urlencoded' --data-binary @-
   ```
   The answer must contain `invalid-input-response` (the dummy token is rejected, the secret is accepted). If it says
   `invalid-input-secret`, the secret is wrong: stop.
3. **Store it** in Secrets Manager through stdin (not as a command-line argument), then forget it:
   ```bash
   printf '{"secretKey":"%s"}' "$TS_SECRET" | aws secretsmanager put-secret-value \
     --secret-id rootslocker-staging/turnstile --secret-string file:///dev/stdin
   unset TS_SECRET
   ```
   Use `rootslocker-production/turnstile` for production. Deploy the frontend with the site key **before** this step:
   once the secret is set, a build without the key fails every form.
4. **Check it end to end** (within about 5 minutes, when the Lambda reloads the secret): on the site, send the contact
   form once. It should succeed. Sending the same token again (for example by replaying the request from the
   browser's network tab) must fail with "Please complete the verification".
