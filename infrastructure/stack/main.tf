# Composition of one complete, isolated ROOTSLOCKER environment. Each environment has its
# own state, KMS key, table, buckets, user pools, functions and distributions — production
# and development resources are never shared.

locals {
  prefix        = "rootslocker-${var.environment}"
  is_production = var.environment == "production"
  # Outside production, email shows the environment in the sender name and subject (matches backend senderAddress).
  env_label    = local.is_production ? "" : upper(var.environment)
  email_sender = local.is_production ? "RootsLocker <${var.email_from}>" : "RootsLocker ${local.env_label} <${var.email_from}>"
  web_origin   = "https://${var.web_domain}"
  tags = merge({
    Project     = "rootslocker"
    Environment = var.environment
    ManagedBy   = "terraform"
  }, var.extra_tags)
  admin_roles = ["SUPER_ADMIN", "OPERATIONS", "SHOPPING_AGENT", "FINANCE", "CONTENT_MANAGER", "SUPPORT", "AUDITOR", "PAYROLL_VIEWER"]
}

module "kms" {
  source = "../modules/kms"
  name   = local.prefix
}

# Shared secret between CloudFront and the API Lambdas (see backend/src/lib/http.ts).
resource "random_password" "origin_verify" {
  length  = 48
  special = false
}

# Cookie value for the hidden admin entry (see modules/cdn): random, never in the repository.
resource "random_password" "admin_gate" {
  length  = 40
  special = false
}

resource "aws_secretsmanager_secret" "origin_verify" {
  name                    = "${local.prefix}/origin-verify"
  kms_key_id              = module.kms.key_arn
  recovery_window_in_days = local.is_production ? 30 : 0
  tags                    = local.tags
}

resource "aws_secretsmanager_secret_version" "origin_verify" {
  secret_id     = aws_secretsmanager_secret.origin_verify.id
  secret_string = random_password.origin_verify.result
}

# Payment-provider credentials. Terraform only writes PLACEHOLDER values once; real keys are
# set out-of-band (console/CLI) and never appear in Git, Terraform variables or state diffs.
# While any value contains "PLACEHOLDER", the app falls back to MANUAL payments.
resource "aws_secretsmanager_secret" "payments" {
  name                    = "${local.prefix}/payment-providers"
  kms_key_id              = module.kms.key_arn
  recovery_window_in_days = local.is_production ? 30 : 0
  tags                    = local.tags
}

resource "aws_secretsmanager_secret_version" "payments_placeholder" {
  secret_id = aws_secretsmanager_secret.payments.id
  secret_string = jsonencode({
    razorpay = {
      keyId         = "rzp_test_PLACEHOLDER"
      keySecret     = "PLACEHOLDER"
      webhookSecret = "PLACEHOLDER"
    }
  })
  lifecycle {
    ignore_changes = [secret_string]
  }
}

# WhatsApp Business Cloud API credentials. Terraform writes PLACEHOLDER values once; the real
# token and phone-number id are set out-of-band (console/CLI). While either contains "PLACEHOLDER"
# no WhatsApp message is sent. See docs/whatsapp.md.
resource "aws_secretsmanager_secret" "whatsapp" {
  name                    = "${local.prefix}/whatsapp"
  kms_key_id              = module.kms.key_arn
  recovery_window_in_days = local.is_production ? 30 : 0
  tags                    = local.tags
}

resource "aws_secretsmanager_secret_version" "whatsapp_placeholder" {
  secret_id = aws_secretsmanager_secret.whatsapp.id
  secret_string = jsonencode({
    whatsapp = {
      accessToken   = "PLACEHOLDER"
      phoneNumberId = "PLACEHOLDER"
      appSecret     = "PLACEHOLDER"
      verifyToken   = "PLACEHOLDER"
    }
  })
  lifecycle {
    ignore_changes = [secret_string]
  }
}

# Anthropic API key for "Can I ship this?" HS-code suggestions. Terraform writes a PLACEHOLDER
# once; the real key is set out-of-band (console/CLI). Until then every search shows
# "needs review" with the WhatsApp button.
resource "aws_secretsmanager_secret" "anthropic" {
  name                    = "${local.prefix}/anthropic"
  kms_key_id              = module.kms.key_arn
  recovery_window_in_days = local.is_production ? 30 : 0
  tags                    = local.tags
}

resource "aws_secretsmanager_secret_version" "anthropic_placeholder" {
  secret_id     = aws_secretsmanager_secret.anthropic.id
  secret_string = jsonencode({ apiKey = "PLACEHOLDER" })
  lifecycle {
    ignore_changes = [secret_string]
  }
}

# Cloudflare Turnstile secret key for the public forms' bot check. Terraform writes a PLACEHOLDER once; set the
# real key out-of-band (console/CLI) as {"secretKey":"..."}. While it is a PLACEHOLDER the API does not enforce the
# bot check, so deploy the front end with NEXT_PUBLIC_TURNSTILE_SITE_KEY FIRST, then set the secret.
resource "aws_secretsmanager_secret" "turnstile" {
  name                    = "${local.prefix}/turnstile"
  kms_key_id              = module.kms.key_arn
  recovery_window_in_days = local.is_production ? 30 : 0
  tags                    = local.tags
}

resource "aws_secretsmanager_secret_version" "turnstile_placeholder" {
  secret_id     = aws_secretsmanager_secret.turnstile.id
  secret_string = jsonencode({ secretKey = "PLACEHOLDER" })
  lifecycle {
    ignore_changes = [secret_string]
  }
}

module "dynamodb" {
  source              = "../modules/dynamodb"
  table_name          = "${local.prefix}-main"
  kms_key_arn         = module.kms.key_arn
  deletion_protection = local.is_production
  tags                = local.tags
}

module "storage" {
  source          = "../modules/storage"
  name_prefix     = local.prefix
  kms_key_arn     = module.kms.key_arn
  allowed_origins = [local.web_origin]
  force_destroy   = !local.is_production
  tags            = local.tags
}

module "ses" {
  source           = "../modules/ses"
  name             = local.prefix
  region           = var.region
  hosted_zone_name = var.hosted_zone_name
  mail_domain      = var.mail_domain
}

# Account ID for the workload permissions boundary ARN (created by infrastructure/bootstrap).
data "aws_caller_identity" "current" {}

module "lambda" {
  source                 = "../modules/lambda"
  name_prefix            = local.prefix
  stage                  = var.environment
  dist_dir               = var.lambda_dist_dir
  table_name             = module.dynamodb.table_name
  table_arn              = module.dynamodb.table_arn
  uploads_bucket         = module.storage.uploads_bucket
  uploads_bucket_arn     = module.storage.uploads_bucket_arn
  kms_key_arn            = module.kms.key_arn
  email_from             = var.email_from
  ses_configuration_set  = module.ses.configuration_set
  app_url                = local.web_origin
  origin_verify_secret   = random_password.origin_verify.result
  customer_pool_issuer   = module.cognito_customer.issuer
  admin_pool_issuer      = module.cognito_admin.issuer
  admin_pool_id          = module.cognito_admin.user_pool_id
  admin_pool_arn         = module.cognito_admin.user_pool_arn
  customer_pool_arn      = module.cognito_customer.user_pool_arn
  customer_client_id     = module.cognito_customer.client_id
  admin_client_id        = module.cognito_admin.client_id
  accept_id_tokens       = var.authorizer_accept_id_tokens
  payment_provider       = var.payment_provider
  payment_secret_arn     = aws_secretsmanager_secret.payments.arn
  anthropic_secret_arn   = aws_secretsmanager_secret.anthropic.arn
  whatsapp_secret_arn    = aws_secretsmanager_secret.whatsapp.arn
  whatsapp_template_name = var.whatsapp_template_name
  turnstile_secret_arn   = aws_secretsmanager_secret.turnstile.arn
  anthropic_model        = var.anthropic_model
  razorpay_currencies    = var.razorpay_currencies
  log_retention_days     = var.log_retention_days
  # Production never filters recipients, whatever is set.
  email_recipient_allowlist = local.is_production ? [] : var.email_recipient_allowlist
  reserved_concurrency      = var.reserved_concurrency
  tags                      = local.tags

  # Security audit 2026-12-01 (F4): created by infrastructure/bootstrap; turn on per environment (rollout step 2).
  permissions_boundary_arn = var.use_permissions_boundary ? "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/rootslocker-workload-boundary" : null
}

module "cognito_customer" {
  source                       = "../modules/cognito"
  name                         = "${local.prefix}-customers"
  self_signup                  = true
  cognito_sign_up_api          = var.cognito_sign_up_api
  mfa                          = "OPTIONAL"
  advanced_security            = var.cognito_threat_protection
  deletion_protection          = local.is_production
  enable_post_confirmation     = true
  post_confirmation_lambda_arn = module.lambda.post_confirmation_arn
  use_ses_email                = var.cognito_email_via_ses
  ses_identity_arn             = module.ses.identity_arn
  email_from                   = local.email_sender
  environment_label            = local.env_label
  app_url                      = local.web_origin
  access_token_minutes         = var.access_token_minutes
  id_token_minutes             = var.id_token_minutes
  tags                         = local.tags
}

module "cognito_admin" {
  source               = "../modules/cognito"
  name                 = "${local.prefix}-admins"
  self_signup          = false
  mfa                  = "ON"
  advanced_security    = var.cognito_threat_protection
  deletion_protection  = local.is_production
  groups               = local.admin_roles
  refresh_token_days   = 1
  access_token_minutes = var.access_token_minutes
  id_token_minutes     = var.id_token_minutes
  use_ses_email        = var.cognito_email_via_ses
  ses_identity_arn     = module.ses.identity_arn
  email_from           = local.email_sender
  environment_label    = local.env_label
  app_url              = local.web_origin
  tags                 = local.tags
}

module "api" {
  source                = "../modules/api"
  name                  = "${local.prefix}-api"
  allowed_origins       = [local.web_origin]
  lambda_invoke_arns    = module.lambda.invoke_arns
  authorizer_cache_ttl  = var.authorizer_cache_ttl_seconds
  lambda_function_names = module.lambda.function_names
  kms_key_arn           = module.kms.key_arn
  log_retention_days    = var.security_log_retention_days # API access log: security evidence, kept as long as the WAF log
  tags                  = local.tags
}

module "waf" {
  source              = "../modules/waf"
  providers           = { aws = aws.us_east_1 }
  name                = local.prefix
  admin_allowed_cidrs = var.admin_allowed_cidrs
  cors_allow_origin   = local.web_origin
  log_retention_days  = var.security_log_retention_days
  tags                = local.tags
}

module "cdn" {
  source = "../modules/cdn"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  name_prefix                    = local.prefix
  region                         = var.region
  hosted_zone_name               = var.hosted_zone_name
  web_domain                     = var.web_domain
  www_redirect                   = var.www_redirect
  api_domain                     = var.api_domain
  web_bucket                     = module.storage.web_bucket
  web_bucket_arn                 = module.storage.web_bucket_arn
  web_bucket_regional_domain     = module.storage.web_bucket_regional_domain
  uploads_bucket_regional_domain = "${module.storage.uploads_bucket}.s3.${var.region}.amazonaws.com"
  logs_bucket_domain             = module.storage.logs_bucket_domain
  api_endpoint_host              = module.api.api_endpoint_host
  web_acl_arn                    = module.waf.web_acl_arn
  origin_verify_secret           = random_password.origin_verify.result
  admin_entry_path               = var.admin_entry_path
  admin_gate_token               = random_password.admin_gate.result
  tags                           = local.tags
}

module "monitoring" {
  source                = "../modules/monitoring"
  name_prefix           = local.prefix
  region                = var.region
  kms_key_arn           = module.kms.key_arn
  alarm_emails          = var.alarm_emails
  lambda_function_names = module.lambda.function_names
  api_id                = module.api.api_id
  table_name            = module.dynamodb.table_name
}
