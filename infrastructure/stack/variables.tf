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

variable "admin_allowed_cidrs" {
  description = "Optional IP allow-list for /admin/ API routes (office/VPN). Empty = no restriction."
  type        = list(string)
  default     = []
}

variable "lambda_dist_dir" {
  description = "Path to backend/dist (built by `npm run build --workspace backend`)"
  type        = string
}

variable "log_retention_days" {
  type    = number
  default = 90
}

variable "extra_tags" {
  type    = map(string)
  default = {}
}
