# One Lambda per bounded context, each with its OWN least-privilege IAM role:
#  - public-api:   read catalog/content/config, write contact tickets, payment webhooks,
#                  create customer accounts at sign-up (customer pool, separate policy below)
#                  (reads the payment-providers secret; e-mails payment confirmations)
#  - customer-api: read/write the table, presign uploads/downloads, send email
#  - admin-api:    same data access as customer-api (RBAC enforced in code per route), plus
#                  staff management in the ADMIN user pool only (never the customer pool)
#  - post-confirmation / scheduled-jobs: table + email

locals {
  functions = {
    # `ai`: reads the Anthropic key ("Can I ship this?"). Timeouts allow for an AI call (API Gateway max 29 s).
    "public-api"                = { memory = 512, timeout = 25, write = true, s3 = "read", email = true, staff = false, payments = true, ai = true }
    "customer-api"              = { memory = 1024, timeout = 28, write = true, s3 = "readwrite", email = true, staff = false, payments = true, ai = true }
    "admin-api"                 = { memory = 1024, timeout = 28, write = true, s3 = "readwrite", email = true, staff = true, payments = true, ai = true }
    "cognito-post-confirmation" = { memory = 512, timeout = 10, write = true, s3 = "none", email = true, staff = false, payments = false, ai = false }
    "scheduled-jobs"            = { memory = 512, timeout = 300, write = true, s3 = "none", email = true, staff = false, payments = false, ai = false }
    # API Gateway Lambda authorizer for /me, /auth and /admin: verifies the access token and asks Cognito
    # (GetUser, which needs no IAM permission) whether it was revoked. No table, bucket, e-mail or secret access.
    # S3 ObjectCreated trigger for customer uploads (customers/…): reads the first bytes of each object and deletes
    # it when they do not match the type it claims to be. Reads and deletes in the uploads bucket only.
    "upload-verifier" = { memory = 256, timeout = 30, write = false, s3 = "read", email = false, staff = false, payments = false, ai = false }
    "authorizer"      = { memory = 256, timeout = 10, write = false, s3 = "none", email = false, staff = false, payments = false, ai = false }
    # Background "Can I ship this?" checks (shopping list), fed by the ship-check SQS queue.
    "ship-check-worker" = { memory = 512, timeout = 60, write = true, s3 = "none", email = false, staff = false, payments = false, ai = true }
  }
  # Functions that queue background checks.
  queue_senders = ["customer-api", "admin-api"]
  # Verify the Turnstile bot check on the public forms.
  captcha_verifiers = ["public-api"]
  # Post-confirmation is a separate resource: Cognito needs its ARN while the API functions
  # need Cognito's issuer — keeping them apart avoids a dependency cycle.
  api_functions = { for k, v in local.functions : k => v if k != "cognito-post-confirmation" }
  common_env = {
    STAGE                               = var.stage
    SERVICE_NAME                        = "rootslocker"
    TABLE_NAME                          = var.table_name
    UPLOADS_BUCKET                      = var.uploads_bucket
    EMAIL_FROM                          = var.email_from
    SES_CONFIGURATION_SET               = var.ses_configuration_set
    APP_URL                             = var.app_url
    LOG_LEVEL                           = var.log_level
    PAYMENT_PROVIDER                    = var.payment_provider
    RAZORPAY_CURRENCIES                 = join(",", var.razorpay_currencies)
    EMAIL_RECIPIENT_ALLOWLIST           = join(",", var.email_recipient_allowlist)
    NODE_OPTIONS                        = "--enable-source-maps"
    AWS_NODEJS_CONNECTION_REUSE_ENABLED = "1"
  }
}

data "archive_file" "bundle" {
  for_each    = local.functions
  type        = "zip"
  source_dir  = "${var.dist_dir}/${each.key}"
  output_path = "${path.module}/.build/${each.key}.zip"
}

data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "fn" {
  for_each           = local.functions
  name               = "${var.name_prefix}-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.assume.json
  tags               = var.tags

  # Ceiling on what the role can ever do (infrastructure/bootstrap: rootslocker-workload-boundary). Null = none yet.
  permissions_boundary = var.permissions_boundary_arn
}

data "aws_iam_policy_document" "fn" {
  for_each = local.functions

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.fn[each.key].arn}:*"]
  }

  dynamic "statement" {
    for_each = contains(["authorizer", "upload-verifier"], each.key) ? [] : [1]
    content {
      sid = "Table"
      actions = concat(
        ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:ConditionCheckItem"],
        each.value.write ? ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"] : [],
      )
      resources = [var.table_arn, "${var.table_arn}/index/*"]
    }
  }

  statement {
    sid       = "Kms"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:Encrypt"]
    resources = [var.kms_key_arn]
  }

  dynamic "statement" {
    for_each = each.value.s3 == "none" ? [] : [1]
    content {
      sid       = "Uploads"
      actions   = each.value.s3 == "readwrite" ? ["s3:GetObject", "s3:PutObject"] : ["s3:GetObject"]
      resources = ["${var.uploads_bucket_arn}/*"]
    }
  }

  dynamic "statement" {
    for_each = each.value.email ? [1] : []
    content {
      sid       = "Email"
      actions   = ["ses:SendEmail"]
      resources = ["*"]
      condition {
        test     = "StringEquals"
        variable = "ses:FromAddress"
        values   = [var.email_from]
      }
    }
  }

  # Payment-provider credentials (Razorpay) — read-only, one secret.
  dynamic "statement" {
    for_each = each.value.payments ? [1] : []
    content {
      sid       = "PaymentProviderSecret"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = [var.payment_secret_arn]
    }
  }

  # Anthropic API key ("Can I ship this?") — read-only, one secret.
  dynamic "statement" {
    for_each = each.value.ai ? [1] : []
    content {
      sid       = "AnthropicSecret"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = [var.anthropic_secret_arn]
    }
  }

  # Queue background "Can I ship this?" checks.
  dynamic "statement" {
    for_each = contains(local.queue_senders, each.key) ? [1] : []
    content {
      sid       = "ShipCheckQueueSend"
      actions   = ["sqs:SendMessage"]
      resources = [aws_sqs_queue.ship_check.arn]
    }
  }

  # Rejected uploads (not what they claim to be) are deleted by the verifier and by the API that finds them.
  # customers/: customer uploads; shopping/: Personal Shopper invoices and photos (removed by staff, rejected files).
  dynamic "statement" {
    for_each = each.key == "upload-verifier" || each.value.s3 == "readwrite" ? [1] : []
    content {
      sid       = "UploadsDeleteRejected"
      actions   = ["s3:DeleteObject"]
      resources = ["${var.uploads_bucket_arn}/customers/*", "${var.uploads_bucket_arn}/shopping/*"]
    }
  }

  # Without s3:ListBucket S3 answers 403 (not 404) for a key that does not exist, so "was it uploaded?" could not be told
  # apart from "not allowed". (An s3:prefix condition does not apply to HeadObject/GetObject, so none is used; these
  # roles can already read every object in the bucket.)
  dynamic "statement" {
    for_each = each.value.s3 == "none" ? [] : [1]
    content {
      sid       = "UploadsExistenceCheck"
      actions   = ["s3:ListBucket"]
      resources = [var.uploads_bucket_arn]
    }
  }

  # Turnstile secret key (public form bot check) — read-only, one secret.
  dynamic "statement" {
    for_each = contains(local.captcha_verifiers, each.key) ? [1] : []
    content {
      sid       = "TurnstileSecret"
      actions   = ["secretsmanager:GetSecretValue"]
      resources = [var.turnstile_secret_arn]
    }
  }

  # The worker consumes the queue.
  dynamic "statement" {
    for_each = each.key == "ship-check-worker" ? [1] : []
    content {
      sid       = "ShipCheckQueueConsume"
      actions   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes", "sqs:ChangeMessageVisibility"]
      resources = [aws_sqs_queue.ship_check.arn]
    }
  }

  # Staff management (Admin → Staff), scoped to the admin user pool.
  dynamic "statement" {
    for_each = each.value.staff ? [1] : []
    content {
      sid = "StaffDirectory"
      actions = [
        "cognito-idp:ListUsers",
        "cognito-idp:ListUsersInGroup",
        "cognito-idp:AdminGetUser",
        "cognito-idp:AdminCreateUser",
        "cognito-idp:AdminListGroupsForUser",
        "cognito-idp:AdminAddUserToGroup",
        "cognito-idp:AdminRemoveUserFromGroup",
        "cognito-idp:AdminDisableUser",
        "cognito-idp:AdminEnableUser",
        "cognito-idp:AdminSetUserPassword",
        "cognito-idp:AdminUpdateUserAttributes",
        "cognito-idp:AdminUserGlobalSignOut",
      ]
      resources = [var.admin_pool_arn]
    }
  }

  statement {
    sid       = "Tracing"
    actions   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
    resources = ["*"]
  }
}

# Customer sign-up (BUG-012): the public API creates customer accounts after checking the emailed code. A separate
# policy, not a statement above: the customer pool depends on the post-confirmation function, which waits for the
# policies above, so referencing the pool there would be a cycle.
resource "aws_iam_role_policy" "customer_signup" {
  name = "customer-signup"
  role = aws_iam_role.fn["public-api"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "CustomerSignUp"
      Effect   = "Allow"
      Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminCreateUser", "cognito-idp:AdminSetUserPassword", "cognito-idp:AdminDeleteUser"]
      Resource = var.customer_pool_arn
    }]
  })
}

# Staff registering customer accounts (Admin → Customers → Register customer): the admin API creates the account with a
# temporary password, can send a new one before the first sign-in, and removes an account it could not finish. Staff
# also deactivate and reactivate customer accounts (sign-in switched off and on, sessions signed out).
resource "aws_iam_role_policy" "customer_accounts_admin" {
  name = "customer-accounts"
  role = aws_iam_role.fn["admin-api"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "CustomerAccountsByStaff"
      Effect   = "Allow"
      Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminCreateUser", "cognito-idp:AdminSetUserPassword", "cognito-idp:AdminDeleteUser", "cognito-idp:AdminUserGlobalSignOut", "cognito-idp:AdminDisableUser", "cognito-idp:AdminEnableUser"]
      Resource = var.customer_pool_arn
    }]
  })
}

# A customer deactivating their own account (Profile → Deactivate account): the customer API switches off the caller's
# sign-in and signs out their sessions. It cannot switch an account back on; only staff reactivate.
resource "aws_iam_role_policy" "customer_self_deactivation" {
  name = "customer-self-deactivation"
  role = aws_iam_role.fn["customer-api"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "CustomerSelfDeactivation"
      Effect   = "Allow"
      Action   = ["cognito-idp:AdminDisableUser", "cognito-idp:AdminUserGlobalSignOut"]
      Resource = var.customer_pool_arn
    }]
  })
}

resource "aws_iam_role_policy" "fn" {
  for_each = local.functions
  name     = "least-privilege"
  role     = aws_iam_role.fn[each.key].id
  policy   = data.aws_iam_policy_document.fn[each.key].json
}

resource "aws_cloudwatch_log_group" "fn" {
  for_each          = local.functions
  name              = "/aws/lambda/${var.name_prefix}-${each.key}"
  retention_in_days = var.log_retention_days
  kms_key_id        = var.kms_key_arn
  tags              = var.tags
}

resource "aws_lambda_function" "fn" {
  for_each         = local.api_functions
  function_name    = "${var.name_prefix}-${each.key}"
  role             = aws_iam_role.fn[each.key].arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.bundle[each.key].output_path
  source_code_hash = data.archive_file.bundle[each.key].output_base64sha256
  memory_size      = each.value.memory
  timeout          = each.value.timeout
  kms_key_arn      = var.kms_key_arn

  # The API functions only accept requests carrying CloudFront's origin-verify secret.
  environment {
    variables = merge(local.common_env, contains(["scheduled-jobs", "ship-check-worker"], each.key) ? {} : {
      ORIGIN_VERIFY_SECRET = var.origin_verify_secret
      CUSTOMER_POOL_ISSUER = var.customer_pool_issuer
      ADMIN_POOL_ISSUER    = var.admin_pool_issuer
      }, each.key == "authorizer" ? {
      CUSTOMER_CLIENT_ID = var.customer_client_id
      ADMIN_CLIENT_ID    = var.admin_client_id
      ACCEPT_ID_TOKENS   = tostring(var.accept_id_tokens)
      } : {}, each.value.payments ? {
      PAYMENT_SECRET_ARN = var.payment_secret_arn
      } : {}, each.value.ai ? {
      ANTHROPIC_SECRET_ARN = var.anthropic_secret_arn
      ANTHROPIC_MODEL      = var.anthropic_model
      } : {}, each.value.staff ? {
      ADMIN_USER_POOL_ID = var.admin_pool_id
      } : {}, contains(local.captcha_verifiers, each.key) ? {
      TURNSTILE_SECRET_ARN = var.turnstile_secret_arn
      } : {}, contains(local.queue_senders, each.key) ? {
      SHIP_CHECK_QUEUE_URL = aws_sqs_queue.ship_check.url
    } : {})
  }

  tracing_config {
    mode = "Active"
  }

  reserved_concurrent_executions = lookup(var.reserved_concurrency, each.key, -1)

  depends_on = [aws_cloudwatch_log_group.fn, aws_iam_role_policy.fn]
  tags       = var.tags
}

resource "aws_lambda_function" "post_confirmation" {
  function_name    = "${var.name_prefix}-cognito-post-confirmation"
  role             = aws_iam_role.fn["cognito-post-confirmation"].arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.bundle["cognito-post-confirmation"].output_path
  source_code_hash = data.archive_file.bundle["cognito-post-confirmation"].output_base64sha256
  memory_size      = 512
  timeout          = 10
  kms_key_arn      = var.kms_key_arn
  environment {
    variables = local.common_env
  }
  tracing_config {
    mode = "Active"
  }
  depends_on = [aws_cloudwatch_log_group.fn, aws_iam_role_policy.fn]
  tags       = var.tags
}

# Customer uploads go straight to S3 with a presigned URL, so the API never sees the bytes. Every new object under
# customers/ is checked by the upload-verifier function (magic numbers); the API checks again before an upload can be
# attached to a request.
resource "aws_lambda_permission" "upload_verifier_s3" {
  statement_id   = "AllowS3Invoke"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.fn["upload-verifier"].function_name
  principal      = "s3.amazonaws.com"
  source_arn     = var.uploads_bucket_arn
  source_account = data.aws_caller_identity.current.account_id
}

resource "aws_s3_bucket_notification" "uploads" {
  bucket = var.uploads_bucket
  lambda_function {
    lambda_function_arn = aws_lambda_function.fn["upload-verifier"].arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "customers/"
  }
  depends_on = [aws_lambda_permission.upload_verifier_s3]
}

data "aws_caller_identity" "current" {}

# "Can I ship this?" background checks: customer-api/admin-api queue jobs; the worker runs them.
resource "aws_sqs_queue" "ship_check_dlq" {
  name                      = "${var.name_prefix}-ship-check-dlq"
  message_retention_seconds = 1209600 # 14 days
  sqs_managed_sse_enabled   = true
  tags                      = var.tags
}

resource "aws_sqs_queue" "ship_check" {
  name                       = "${var.name_prefix}-ship-check"
  visibility_timeout_seconds = 360 # 6 × the worker timeout
  message_retention_seconds  = 86400
  sqs_managed_sse_enabled    = true
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.ship_check_dlq.arn
    maxReceiveCount     = 3
  })
  tags = var.tags
}

resource "aws_lambda_event_source_mapping" "ship_check" {
  event_source_arn        = aws_sqs_queue.ship_check.arn
  function_name           = aws_lambda_function.fn["ship-check-worker"].arn
  batch_size              = 5
  function_response_types = ["ReportBatchItemFailures"]
  scaling_config {
    maximum_concurrency = 5 # keeps AI calls and DynamoDB writes gentle
  }
}

# Daily storage-period reminders.
resource "aws_cloudwatch_event_rule" "daily" {
  name                = "${var.name_prefix}-daily-jobs"
  schedule_expression = "cron(30 3 * * ? *)" # 09:00 IST
}

resource "aws_cloudwatch_event_target" "daily" {
  rule = aws_cloudwatch_event_rule.daily.name
  arn  = aws_lambda_function.fn["scheduled-jobs"].arn
}

resource "aws_lambda_permission" "daily" {
  statement_id  = "AllowEventBridge"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.fn["scheduled-jobs"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.daily.arn
}

# Hourly: releases discounts held by unpaid orders once their hold ends (Customer Benefits, 48 hours by default).
resource "aws_cloudwatch_event_rule" "hourly" {
  name                = "${var.name_prefix}-hourly-jobs"
  schedule_expression = "rate(1 hour)"
}

resource "aws_cloudwatch_event_target" "hourly" {
  rule  = aws_cloudwatch_event_rule.hourly.name
  arn   = aws_lambda_function.fn["scheduled-jobs"].arn
  input = jsonencode({ jobs = ["offerHolds"] })
}

resource "aws_lambda_permission" "hourly" {
  statement_id  = "AllowEventBridgeHourly"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.fn["scheduled-jobs"].function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.hourly.arn
}

variable "name_prefix" { type = string }
variable "stage" { type = string }
variable "dist_dir" { type = string }
variable "table_name" { type = string }
variable "table_arn" { type = string }
variable "uploads_bucket" { type = string }
variable "uploads_bucket_arn" { type = string }
variable "kms_key_arn" { type = string }
variable "email_from" { type = string }
variable "ses_configuration_set" { type = string }
variable "app_url" { type = string }
variable "origin_verify_secret" {
  type      = string
  sensitive = true
}
variable "customer_pool_issuer" {
  type    = string
  default = ""
}
variable "admin_pool_issuer" {
  type    = string
  default = ""
}
variable "customer_client_id" {
  type    = string
  default = ""
}
variable "admin_client_id" {
  type    = string
  default = ""
}
variable "accept_id_tokens" {
  description = "Authorizer also accepts non-revocable ID tokens (transition aid)."
  type        = bool
  default     = false
}
variable "admin_pool_id" { type = string }
variable "payment_secret_arn" { type = string }
variable "anthropic_secret_arn" { type = string }
variable "turnstile_secret_arn" { type = string }
variable "anthropic_model" {
  type    = string
  default = "claude-sonnet-5-5"
}
variable "payment_provider" {
  type    = string
  default = "MANUAL"
}
variable "razorpay_currencies" {
  type    = list(string)
  default = ["INR"]
}
variable "email_recipient_allowlist" {
  description = "Non-production only: the only addresses (or @domains) the app emails. Empty sends to anyone. Ignored in production."
  type        = list(string)
  default     = []
}
variable "admin_pool_arn" { type = string }
variable "customer_pool_arn" {
  description = "Customer user pool; only public-api may create accounts in it (sign-up)."
  type        = string
}
variable "log_level" {
  type    = string
  default = "info"
}
variable "log_retention_days" {
  type    = number
  default = 90
}
variable "reserved_concurrency" {
  type    = map(number)
  default = {}
}
variable "tags" {
  type    = map(string)
  default = {}
}
variable "permissions_boundary_arn" {
  description = "Permissions boundary for every function role (null = none)."
  type        = string
  default     = null
}

output "post_confirmation_arn" { value = aws_lambda_function.post_confirmation.arn }
output "function_arns" { value = { for k, f in aws_lambda_function.fn : k => f.arn } }
output "function_names" { value = merge({ for k, f in aws_lambda_function.fn : k => f.function_name }, { "cognito-post-confirmation" = aws_lambda_function.post_confirmation.function_name }) }
output "ship_check_dlq_name" { value = aws_sqs_queue.ship_check_dlq.name }
output "invoke_arns" { value = { for k, f in aws_lambda_function.fn : k => f.invoke_arn } }
