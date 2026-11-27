# WAF for CloudFront (must be created in us-east-1). Shared by the web and API distributions.
locals {
  public_limits = {
    contact = { name = "RateLimitContactForm", priority = 50, path = "/public/contact", limit = var.rate_limit_forms_5min, metric = "rate-limit-contact" }
    # "Can I ship this?" — each classification can call a paid AI API. The app also limits each visitor
    # and caps AI calls per day; this stops floods before they reach the Lambda.
    classify = { name = "RateLimitShipCheck", priority = 51, path = "/public/ship-check/classify", limit = var.rate_limit_classify_5min, metric = "rate-limit-ship-check" }
    quote    = { name = "RateLimitQuoteRequests", priority = 52, path = "/public/quote-requests", limit = var.rate_limit_forms_5min, metric = "rate-limit-quote" }
    # Sign-up and its code check (/public/sign-up and /public/sign-up/verify): each start e-mails the address.
    signup = { name = "RateLimitSignUp", priority = 53, path = "/public/sign-up", limit = var.rate_limit_forms_5min, metric = "rate-limit-sign-up" }
    public = { name = "RateLimitPublicApi", priority = 60, path = "/public/", limit = var.rate_limit_public_5min, metric = "rate-limit-public" }
  }
}

resource "aws_wafv2_web_acl" "this" {
  name  = var.name
  scope = "CLOUDFRONT"

  default_action {
    allow {}
  }

  # What a throttled caller sees (HTTP 429). The front end shows `message` as-is.
  custom_response_body {
    key          = "rate-limited"
    content_type = "APPLICATION_JSON"
    content      = jsonencode({ error = { code = "RATE_LIMITED", message = "Too many requests. Please wait a few minutes and try again." } })
  }

  rule {
    name     = "AWSManagedCommon"
    priority = 10
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesCommonRuleSet"
        # The 8 KB body limit would block legitimate admin saves (carrier rate cards, legal pages).
        # Counted instead of blocked; the API enforces its own 256 KB limit. Uploads go straight to S3.
        rule_action_override {
          name = "SizeRestrictions_BODY"
          action_to_use {
            count {}
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "common"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "AWSManagedKnownBadInputs"
    priority = 20
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesKnownBadInputsRuleSet"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "bad-inputs"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "AWSManagedIpReputation"
    priority = 30
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesAmazonIpReputationList"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "ip-reputation"
      sampled_requests_enabled   = true
    }
  }

  # General per-IP rate limit (requests per 5 minutes), for the whole site and API.
  rule {
    name     = "RateLimitPerIp"
    priority = 40
    action {
      block {
        custom_response {
          response_code            = 429
          custom_response_body_key = "rate-limited"
          response_header {
            name  = "access-control-allow-origin"
            value = var.cors_allow_origin
          }
        }
      }
    }
    statement {
      rate_based_statement {
        limit              = var.rate_limit_per_5min
        aggregate_key_type = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "rate-limit"
      sampled_requests_enabled   = true
    }
  }

  # Tighter per-IP limits on the anonymous endpoints that send e-mail, create tickets or call the paid AI
  # classifier, then a looser one for the rest of /public/*. Each rule counts the requests of one IP per
  # 5 minutes and answers 429 (with CORS headers, so the browser can read it) once the limit is passed.
  # Specific rules have lower priority numbers so they are evaluated before the catch-all.
  dynamic "rule" {
    for_each = local.public_limits
    content {
      name     = rule.value.name
      priority = rule.value.priority
      action {
        block {
          custom_response {
            response_code            = 429
            custom_response_body_key = "rate-limited"
            response_header {
              name  = "access-control-allow-origin"
              value = var.cors_allow_origin
            }
          }
        }
      }
      statement {
        rate_based_statement {
          limit                 = rule.value.limit
          aggregate_key_type    = "IP"
          evaluation_window_sec = 300
          # Normally just "this path". During a load test (load_test_cidrs set, staging only) also "and not the
          # load generator's IP", so one machine can send a soak test's traffic without being rate limited.
          scope_down_statement {
            dynamic "byte_match_statement" {
              for_each = length(var.load_test_cidrs) == 0 ? [1] : []
              content {
                search_string         = rule.value.path
                positional_constraint = "STARTS_WITH"
                field_to_match {
                  uri_path {}
                }
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
            dynamic "and_statement" {
              for_each = length(var.load_test_cidrs) > 0 ? [1] : []
              content {
                statement {
                  byte_match_statement {
                    search_string         = rule.value.path
                    positional_constraint = "STARTS_WITH"
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "LOWERCASE"
                    }
                  }
                }
                statement {
                  not_statement {
                    statement {
                      ip_set_reference_statement {
                        arn = aws_wafv2_ip_set.load_test[0].arn
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = rule.value.metric
        sampled_requests_enabled   = true
      }
    }
  }

  # Optional: restrict the admin API to office/VPN IP ranges.
  dynamic "rule" {
    for_each = length(var.admin_allowed_cidrs) > 0 ? [1] : []
    content {
      name     = "AdminIpAllowList"
      priority = 5
      action {
        block {}
      }
      statement {
        and_statement {
          statement {
            byte_match_statement {
              search_string         = "/admin/"
              positional_constraint = "STARTS_WITH"
              field_to_match {
                uri_path {}
              }
              text_transformation {
                priority = 0
                type     = "LOWERCASE"
              }
            }
          }
          statement {
            not_statement {
              statement {
                ip_set_reference_statement {
                  arn = aws_wafv2_ip_set.admin[0].arn
                }
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "admin-allowlist"
        sampled_requests_enabled   = true
      }
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = var.name
    sampled_requests_enabled   = true
  }

  tags = var.tags
}

# Request log for the web ACL (SOC 2: evidence of what the WAF allowed, blocked and rate-limited). The log group name must start
# with "aws-waf-logs-" and live in the ACL's region (us-east-1, via this module's provider). The credentials in the
# Authorization header and cookies are redacted so the log never holds a usable token or session.
resource "aws_cloudwatch_log_group" "waf" {
  name              = "aws-waf-logs-${var.name}"
  retention_in_days = var.log_retention_days
  tags              = var.tags
}

resource "aws_wafv2_web_acl_logging_configuration" "this" {
  resource_arn            = aws_wafv2_web_acl.this.arn
  log_destination_configs = [aws_cloudwatch_log_group.waf.arn]

  redacted_fields {
    single_header {
      name = "authorization"
    }
  }
  redacted_fields {
    single_header {
      name = "cookie"
    }
  }
}

resource "aws_wafv2_ip_set" "admin" {
  count              = length(var.admin_allowed_cidrs) > 0 ? 1 : 0
  name               = "${var.name}-admin"
  scope              = "CLOUDFRONT"
  ip_address_version = "IPV4"
  addresses          = var.admin_allowed_cidrs
}

# Load generator for a soak/load test (tests/perf/ec2). The per-IP rate limits skip these addresses; the managed
# rule groups still apply. Staging only: the stack never passes it for production. Empty it after the test.
resource "aws_wafv2_ip_set" "load_test" {
  count              = length(var.load_test_cidrs) > 0 ? 1 : 0
  name               = "${var.name}-load-test"
  scope              = "CLOUDFRONT"
  ip_address_version = "IPV4"
  addresses          = var.load_test_cidrs
}

variable "load_test_cidrs" {
  description = "Load-generator IPs (/32) exempt from the per-IP rate limits during a soak test. Empty = none."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for c in var.load_test_cidrs : can(regex("^\\d{1,3}(\\.\\d{1,3}){3}/32$", c))])
    error_message = "List single IPv4 addresses as /32, e.g. 203.0.113.10/32."
  }
}

variable "name" { type = string }
variable "log_retention_days" {
  description = "Retention of the WAF request log in CloudWatch Logs."
  type        = number
  default     = 365
}
variable "rate_limit_per_5min" {
  type    = number
  default = 2000
}
variable "rate_limit_classify_5min" {
  description = "Per-IP requests to /public/ship-check/classify per 5 minutes."
  type        = number
  default     = 20
  validation {
    condition     = var.rate_limit_classify_5min >= 10
    error_message = "AWS WAF rate-based rules need a limit of at least 10."
  }
}
variable "rate_limit_forms_5min" {
  description = "Per-IP requests to /public/contact and (separately) /public/quote-requests per 5 minutes. AWS WAF's minimum is 10; the API itself enforces 5 per 5 minutes."
  type        = number
  default     = 10
  validation {
    condition     = var.rate_limit_forms_5min >= 10
    error_message = "AWS WAF rate-based rules need a limit of at least 10."
  }
}
variable "rate_limit_public_5min" {
  description = "Per-IP requests to the rest of /public/* per 5 minutes."
  type        = number
  default     = 600
  validation {
    condition     = var.rate_limit_public_5min >= 10
    error_message = "AWS WAF rate-based rules need a limit of at least 10."
  }
}
variable "cors_allow_origin" {
  description = "Web origin allowed to read the 429 response (a WAF block carries no API Gateway CORS headers)."
  type        = string
}
variable "admin_allowed_cidrs" {
  type    = list(string)
  default = []
}
variable "tags" {
  type    = map(string)
  default = {}
}

output "web_acl_arn" { value = aws_wafv2_web_acl.this.arn }
output "web_acl_name" { value = aws_wafv2_web_acl.this.name }
