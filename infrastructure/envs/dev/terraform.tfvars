hosted_zone_name = "dev.rootslocker.com"
web_domain       = "dev.rootslocker.com"
api_domain       = "api.dev.rootslocker.com"
mail_domain      = "dev.rootslocker.com"
email_from       = "no-reply@dev.rootslocker.com"
alarm_emails     = ["ops@dev.rootslocker.com"]
# admin_allowed_cidrs = ["203.0.113.0/24"]

# First apply: keep false. After SES shows the domain as verified, set true and apply again.
cognito_email_via_ses = true

# Payments: set to "RAZORPAY" after adding keys to the <prefix>/payment-providers secret (see docs/payments.md).
payment_provider    = "RAZORPAY"
razorpay_currencies = ["INR"]

# Token lifetimes default to 30 minutes (envs/dev/main.tf); override here if needed.
access_token_minutes         = 30
id_token_minutes             = 30
authorizer_cache_ttl_seconds = 30

# BUG-001 two-step rollout (see docs/bugfixes/BUG-001.md):
#   Step 1 (API first, before the new front end is live): uncomment the next line, build backend, apply.
#   Step 3 (after the front end is deployed): remove/comment it again and apply.
# authorizer_accept_id_tokens = true
