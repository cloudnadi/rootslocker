# ROOTSLOCKER — staging environment. Separate state file, separate AWS resources.
terraform {
  required_version = ">= 1.11" # S3 native state locking (use_lockfile) is stable from 1.11
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.72"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.6"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
  # Partial backend config: bucket/table come from backend.hcl (see bootstrap/).
  backend "s3" {
    key     = "rootslocker/staging/terraform.tfstate"
    encrypt = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "rootslocker", Environment = "staging" }
  }
}

# CloudFront certificates and WAF must live in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags {
    tags = { Project = "rootslocker", Environment = "staging" }
  }
}

module "stack" {
  source = "../../stack"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  environment         = "staging"
  region              = var.region
  hosted_zone_name    = var.hosted_zone_name
  web_domain          = var.web_domain
  api_domain          = var.api_domain
  mail_domain         = var.mail_domain
  email_from          = var.email_from
  alarm_emails        = var.alarm_emails
  admin_allowed_cidrs = var.admin_allowed_cidrs
  admin_entry_path    = var.admin_entry_path
  lambda_dist_dir     = "${path.root}/../../../backend/dist"
  log_retention_days  = var.log_retention_days

  cognito_email_via_ses        = var.cognito_email_via_ses
  cognito_threat_protection    = var.cognito_threat_protection
  use_permissions_boundary     = var.use_permissions_boundary
  reserved_concurrency         = var.reserved_concurrency
  access_token_minutes         = var.access_token_minutes
  id_token_minutes             = var.id_token_minutes
  authorizer_accept_id_tokens  = var.authorizer_accept_id_tokens
  authorizer_cache_ttl_seconds = var.authorizer_cache_ttl_seconds
  payment_provider             = var.payment_provider
  razorpay_currencies          = var.razorpay_currencies
  email_recipient_allowlist    = var.email_recipient_allowlist
}

variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "hosted_zone_name" { type = string }
variable "web_domain" { type = string }
variable "api_domain" { type = string }
variable "mail_domain" { type = string }
variable "email_from" { type = string }
variable "alarm_emails" {
  type    = list(string)
  default = []
}
variable "admin_entry_path" {
  description = "Secret path that unlocks /admin/ in a browser (see modules/cdn). Set in TF_VARS, not in this repository."
  type        = string
  default     = ""
  sensitive   = true
}

variable "admin_allowed_cidrs" {
  type    = list(string)
  default = []
}
variable "cognito_email_via_ses" {
  description = "Set true after the SES domain is verified (see docs/deployment.md)."
  type        = bool
  default     = false
}
variable "use_permissions_boundary" {
  description = "Permissions boundary on every workload role (security audit 2026-12-01, F4 rollout step 2)."
  type        = bool
  default     = false
}
variable "cognito_threat_protection" {
  description = "Enable Cognito PLUS-plan threat protection (extra cost per monthly active user)."
  type        = bool
  default     = false
}
variable "reserved_concurrency" {
  type    = map(number)
  default = {}
}
variable "access_token_minutes" {
  description = "Cognito access token lifetime in minutes (5-1440). Staging: 30."
  type        = number
  default     = 30
}
variable "id_token_minutes" {
  description = "Cognito ID token lifetime in minutes (5-1440). Staging: 30."
  type        = number
  default     = 30
}
variable "authorizer_accept_id_tokens" {
  description = "Transition aid: authorizer also accepts non-revocable ID tokens. Keep false except while rolling out the new front end."
  type        = bool
  default     = false
}
variable "authorizer_cache_ttl_seconds" {
  description = "Authorizer decision cache per token (0-3600 s); the maximum delay before a signed-out token gets 401."
  type        = number
  default     = 30
}
variable "log_retention_days" {
  type    = number
  default = 30
}

output "stack" {
  value = module.stack
}

variable "payment_provider" {
  description = "Default payment provider: MANUAL or RAZORPAY. RAZORPAY falls back to MANUAL until real keys are in the payment-providers secret."
  type        = string
  default     = "MANUAL"
}

variable "email_recipient_allowlist" {
  description = "The app emails only these addresses (\"qa@example.com\") or domains (\"@rootslocker.com\"). Empty sends to anyone."
  type        = list(string)
  default     = []
}

variable "razorpay_currencies" {
  description = "Currencies charged through Razorpay (INR, plus others once international payments are enabled on the Razorpay account)."
  type        = list(string)
  default     = ["INR"]
}
