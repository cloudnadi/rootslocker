hosted_zone_name         = "stg.rootslocker.com"
web_domain               = "stg.rootslocker.com"
api_domain               = "api.stg.rootslocker.com"
mail_domain              = "stg.rootslocker.com"
email_from               = "no-reply@stg.rootslocker.com"
alarm_emails             = ["ops@rootslocker.com"]
use_permissions_boundary = true
# Admin API and admin portal (/admin/*) are reachable only from these IPv4 ranges (office/VPN); other clients get HTTP 403 from the WAF.
# IPv6 clients are blocked too. CI deploys use the TF_VARS GitHub variable, not this file: keep the two in step.
admin_allowed_cidrs = []
# Hidden admin entry (no WAF cost): set admin_entry_path in the TF_VARS GitHub variable only, never here.
# See docs/admin-guide.md#opening-the-admin-portal.

# First apply: keep false. After SES shows the domain as verified, set true and apply again.
cognito_email_via_ses = true

# Staging emails are labelled [STAGING] and sent from "RootsLocker STAGING". To stop staging emailing anyone outside
# the team, list the allowed addresses or @domains (CI deploys use TF_VARS: keep the two in step).
# email_recipient_allowlist = ["@rootslocker.com"]

# Payments: set to "RAZORPAY" after adding keys to the <prefix>/payment-providers secret (see docs/payments.md).
payment_provider    = "RAZORPAY"
razorpay_currencies = ["INR"]

# Token lifetimes default to 30 minutes (envs/staging/main.tf); override here if needed.
access_token_minutes         = 30
id_token_minutes             = 30
authorizer_cache_ttl_seconds = 30

# BUG-001 two-step rollout (see docs/bugfixes/BUG-001.md):
#   Step 1 (API first, before the new front end is live): uncomment the next line, build backend, apply.
#   Step 3 (after the front end is deployed): remove/comment it again and apply.
# authorizer_accept_id_tokens = true
