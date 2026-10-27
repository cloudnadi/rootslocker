# ROOTSLOCKER — production environment. Separate state file, separate AWS resources.
terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.70"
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
    key     = "rootslocker/production/terraform.tfstate"
    encrypt = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "rootslocker", Environment = "production" }
  }
}

# CloudFront certificates and WAF must live in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags {
    tags = { Project = "rootslocker", Environment = "production" }
  }
}

module "stack" {
  source = "../../stack"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  environment         = "production"
  region              = var.region
  hosted_zone_name    = var.hosted_zone_name
  web_domain          = var.web_domain
  api_domain          = var.api_domain
  mail_domain         = var.mail_domain
  email_from          = var.email_from
  alarm_emails        = var.alarm_emails
  admin_allowed_cidrs = var.admin_allowed_cidrs
  lambda_dist_dir     = "${path.root}/../../../backend/dist"
  log_retention_days  = var.log_retention_days

  cognito_email_via_ses     = var.cognito_email_via_ses
  cognito_threat_protection = var.cognito_threat_protection
  reserved_concurrency      = var.reserved_concurrency
  payment_provider          = var.payment_provider
  razorpay_currencies       = var.razorpay_currencies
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
variable "admin_allowed_cidrs" {
  type    = list(string)
  default = []
}
variable "cognito_email_via_ses" {
  description = "Set true after the SES domain is verified (see docs/deployment.md)."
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
variable "log_retention_days" {
  type    = number
  default = 365
}

output "stack" {
  value = module.stack
}

variable "payment_provider" {
  description = "Default payment provider: MANUAL or RAZORPAY. RAZORPAY falls back to MANUAL until real keys are in the payment-providers secret."
  type        = string
  default     = "MANUAL"
}

variable "razorpay_currencies" {
  description = "Currencies charged through Razorpay (INR, plus others once international payments are enabled on the Razorpay account)."
  type        = list(string)
  default     = ["INR"]
}
