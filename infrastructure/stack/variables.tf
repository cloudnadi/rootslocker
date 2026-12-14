variable "environment" {
  description = "dev | staging | production"
  type        = string
  validation {
    condition     = contains(["dev", "staging", "production"], var.environment)
    error_message = "environment must be dev, staging or production."
  }
}

variable "region" {
  type    = string
  default = "ap-south-1"
}

variable "hosted_zone_name" {
  description = "Route 53 public hosted zone, e.g. rootslocker.com"
  type        = string
}

variable "web_domain" {
  description = "e.g. rootslocker.com (production) or dev.rootslocker.com"
  type        = string
}

variable "www_redirect" {
  description = "Also serve www.<web_domain> and redirect it (301) to web_domain (production, where web_domain is the apex)."
  type        = bool
  default     = false
}

variable "api_domain" {
  description = "e.g. api.rootslocker.com"
  type        = string
}

variable "mail_domain" {
  description = "Domain used as the e-mail sender (SES identity)"
  type        = string
}

variable "email_from" {
  description = "From address for transactional e-mail, e.g. no-reply@rootslocker.com"
  type        = string
}

variable "alarm_emails" {
  type    = list(string)
  default = []
}

variable "admin_entry_path" {
  description = "Secret path that unlocks the admin portal (/admin/) in a browser; without it /admin/ answers 404. Empty = no gate. Keep it out of the repository (set it in the TF_VARS GitHub variable)."
  type        = string
  default     = ""
}

variable "admin_allowed_cidrs" {
  description = "Optional IP allow-list for /admin/ API routes (office/VPN). Empty = no restriction."
  type        = list(string)
  default     = []
}

variable "lambda_dist_dir" {
  description = "Path to backend/dist (built by `npm run build --workspace backend`)"
  type        = string
}

variable "cognito_email_via_ses" {
  description = <<-EOT
    Send Cognito e-mails (verification codes, password resets) through SES from your own domain.
    Leave false on the FIRST apply: Cognito rejects an SES identity that is not verified yet.
    Set true once the SES domain shows "Verified" (DKIM), then apply again. While false, Cognito's
    built-in sender is used (limited to ~50 e-mails/day — fine for setup, not for launch).
  EOT
  type        = bool
  default     = false
}

variable "cognito_sign_up_api" {
  description = "Leave false. True re-opens Cognito's own SignUp (which reveals registered emails, BUG-012); only to keep an old website build working during a staged rollout."
  type        = bool
  default     = false
}

variable "use_permissions_boundary" {
  description = "Give every workload role the rootslocker-workload-boundary permissions boundary. Needs the boundary policy from infrastructure/bootstrap first (security audit 2026-12-01, F4 rollout step 2)."
  type        = bool
  default     = false
}

variable "cognito_threat_protection" {
  description = "Cognito threat protection (compromised-credential and adaptive-auth checks). Requires the Cognito PLUS plan, billed per monthly active user — recommended for production once launched."
  type        = bool
  default     = false
}

variable "access_token_minutes" {
  description = "Lifetime of Cognito access tokens (customer and admin pools), 5-1440 minutes. Shorter = less exposure if a token leaks."
  type        = number
  default     = 60
}

variable "id_token_minutes" {
  description = "Lifetime of Cognito ID tokens (customer and admin pools), 5-1440 minutes."
  type        = number
  default     = 60
}

variable "authorizer_accept_id_tokens" {
  description = "Transition aid: let the API authorizer also accept (non-revocable) ID tokens, so browsers still running the old front end keep working while it is redeployed. Set back to false once the new front end is live; ID tokens are then rejected with 401."
  type        = bool
  default     = false
}

variable "authorizer_cache_ttl_seconds" {
  description = "How long API Gateway caches an authorizer decision per token (0-3600). This is the maximum delay before a signed-out access token starts getting 401."
  type        = number
  default     = 30
}

variable "reserved_concurrency" {
  description = "Optional reserved Lambda concurrency per function, e.g. { \"public-api\" = 50 }. New AWS accounts have a concurrency quota of 10 — request an increase before setting this."
  type        = map(number)
  default     = {}
}

variable "log_retention_days" {
  type    = number
  default = 90
}

variable "extra_tags" {
  type    = map(string)
  default = {}
}

variable "payment_provider" {
  description = "Default payment provider: MANUAL or RAZORPAY."
  type        = string
  default     = "MANUAL"
  validation {
    condition     = contains(["MANUAL", "RAZORPAY"], var.payment_provider)
    error_message = "payment_provider must be MANUAL or RAZORPAY."
  }
}

variable "razorpay_currencies" {
  description = "Currencies charged through Razorpay."
  type        = list(string)
  default     = ["INR"]
}

variable "email_recipient_allowlist" {
  description = "Non-production only: the app emails only these addresses (\"qa@example.com\") or domains (\"@rootslocker.com\"). Empty sends to anyone. Ignored in production."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for e in var.email_recipient_allowlist : can(regex("^([^@\\s,]+)?@[^@\\s,]+\\.[^@\\s,]+$", e))])
    error_message = "Each entry must be an email address or an @domain."
  }
}

variable "anthropic_model" {
  description = "Claude model used for \"Can I ship this?\" HS-code suggestions."
  type        = string
  default     = "claude-sonnet-5-5"
}

variable "security_log_retention_days" {
  description = "Retention of security logs kept in CloudWatch Logs: the WAF request log and the API Gateway access log. SOC 2 auditors typically expect about a year. Separate from log_retention_days, which covers the Lambda application logs. (CloudFront access logs in S3 already expire after 365 days, set in the storage module.)"
  type        = number
  default     = 365
}

variable "whatsapp_template_name" {
  description = "Name of the approved WhatsApp Utility template used for status updates (see docs/whatsapp.md)."
  type        = string
  default     = "rootslocker_update"
}
