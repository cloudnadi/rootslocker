# Account-level security baseline (SOC 2 detective controls): an audit trail of every API call (CloudTrail), threat
# detection (GuardDuty), configuration history and drift rules (AWS Config), and alerts to a mailbox.
#
# Opt-in: nothing here is created until `enable_security_baseline = true`, because these services bill per use and an
# account may already get them from an AWS Organization (a second trail would be a second, paid copy). Check first:
#   aws cloudtrail describe-trails; aws guardduty list-detectors; aws configservice describe-configuration-recorders
#
# One set per AWS account, in var.region. CloudTrail is multi-region; GuardDuty and Config are regional, so repeat them
# in any other region you use. The audit buckets are protected with prevent_destroy: the logs are evidence.

locals {
  # Each service can be switched off on its own (an account or AWS Organization may already have it), but only matters once
  # enable_security_baseline is true.
  trail_on      = var.enable_security_baseline && var.enable_cloudtrail ? 1 : 0
  guardduty_on  = var.enable_security_baseline && var.enable_guardduty ? 1 : 0
  config_on     = var.enable_security_baseline && var.enable_config ? 1 : 0
  alerts_on     = local.guardduty_on + local.config_on > 0 ? 1 : 0 # the alert topic serves GuardDuty and Config
  kms_on        = local.trail_on + local.alerts_on > 0 ? 1 : 0     # the key encrypts the trail and the alert topic
  account_id    = data.aws_caller_identity.current.account_id
  trail_name    = "rootslocker-account-trail"
  trail_bucket  = "rootslocker-cloudtrail-${local.account_id}"
  config_bucket = "rootslocker-config-${local.account_id}"
  trail_arn     = "arn:aws:cloudtrail:${var.region}:${local.account_id}:trail/${local.trail_name}"
  audit_buckets = merge(local.trail_on == 1 ? { trail = local.trail_bucket } : {}, local.config_on == 1 ? { config = local.config_bucket } : {})
}

# ---------------------------------------------------------------------------------------------------------------------
# Audit-log buckets (CloudTrail and Config): private, versioned, TLS-only, expiring after the retention period.
# ---------------------------------------------------------------------------------------------------------------------
resource "aws_s3_bucket" "audit" {
  for_each = local.audit_buckets
  bucket   = each.value
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "audit" {
  for_each                = aws_s3_bucket.audit
  bucket                  = each.value.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "audit" {
  for_each = aws_s3_bucket.audit
  bucket   = each.value.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "audit" {
  for_each = aws_s3_bucket.audit
  bucket   = each.value.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "audit" {
  for_each = aws_s3_bucket.audit
  bucket   = each.value.id
  rule {
    id     = "expire-after-retention"
    status = "Enabled"
    filter {}
    expiration {
      days = var.security_log_retention_days
    }
    noncurrent_version_expiration {
      noncurrent_days = var.security_log_retention_days
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}

data "aws_iam_policy_document" "trail_bucket" {
  count = local.trail_on
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.audit["trail"].arn, "${aws_s3_bucket.audit["trail"].arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
  statement {
    sid       = "AWSCloudTrailAclCheck"
    actions   = ["s3:GetBucketAcl"]
    resources = [aws_s3_bucket.audit["trail"].arn]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }
  }
  statement {
    sid       = "AWSCloudTrailWrite"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.audit["trail"].arn}/AWSLogs/${local.account_id}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }
  }
}

resource "aws_s3_bucket_policy" "trail" {
  count      = local.trail_on
  bucket     = aws_s3_bucket.audit["trail"].id
  policy     = data.aws_iam_policy_document.trail_bucket[0].json
  depends_on = [aws_s3_bucket_public_access_block.audit]
}

data "aws_iam_policy_document" "config_bucket" {
  count = local.config_on
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.audit["config"].arn, "${aws_s3_bucket.audit["config"].arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
  statement {
    sid       = "AWSConfigBucketPermissionsCheck"
    actions   = ["s3:GetBucketAcl", "s3:ListBucket"]
    resources = [aws_s3_bucket.audit["config"].arn]
    principals {
      type        = "Service"
      identifiers = ["config.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceAccount"
      values   = [local.account_id]
    }
  }
  statement {
    sid       = "AWSConfigBucketDelivery"
    actions   = ["s3:PutObject"]
    resources = ["${aws_s3_bucket.audit["config"].arn}/AWSLogs/${local.account_id}/Config/*"]
    principals {
      type        = "Service"
      identifiers = ["config.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceAccount"
      values   = [local.account_id]
    }
  }
}

resource "aws_s3_bucket_policy" "config" {
  count      = local.config_on
  bucket     = aws_s3_bucket.audit["config"].id
  policy     = data.aws_iam_policy_document.config_bucket[0].json
  depends_on = [aws_s3_bucket_public_access_block.audit]
}

# ---------------------------------------------------------------------------------------------------------------------
# Customer-managed key for the CloudTrail log files and the security-alert topic (rotation on). The key policy lets
# CloudTrail encrypt the trail and EventBridge publish to the encrypted topic; everything else goes through IAM in this account.
# ---------------------------------------------------------------------------------------------------------------------
data "aws_iam_policy_document" "security_key" {
  count = local.kms_on
  statement {
    sid       = "EnableAccountAdministration"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${local.account_id}:root"]
    }
  }
  statement {
    sid       = "AllowCloudTrailToEncryptLogs"
    actions   = ["kms:GenerateDataKey*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }
    condition {
      test     = "StringLike"
      variable = "kms:EncryptionContext:aws:cloudtrail:arn"
      values   = ["arn:aws:cloudtrail:*:${local.account_id}:trail/*"]
    }
  }
  statement {
    sid       = "AllowCloudTrailToDescribeKey"
    actions   = ["kms:DescribeKey"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }
  }
  statement {
    sid       = "AllowEventBridgeToPublishToTheEncryptedTopic"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey*"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
  }
}

resource "aws_kms_key" "security" {
  count                   = local.kms_on
  description             = "ROOTSLOCKER security logging: CloudTrail log files and security alerts"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy                  = data.aws_iam_policy_document.security_key[0].json
}

resource "aws_kms_alias" "security" {
  count         = local.kms_on
  name          = "alias/rootslocker-security"
  target_key_id = aws_kms_key.security[0].key_id
}

# ---------------------------------------------------------------------------------------------------------------------
# CloudTrail: management events from every region, with log-file integrity validation (tamper evidence).
# ---------------------------------------------------------------------------------------------------------------------
resource "aws_cloudtrail" "main" {
  count                         = local.trail_on
  name                          = local.trail_name
  s3_bucket_name                = aws_s3_bucket.audit["trail"].id
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true
  kms_key_id                    = aws_kms_key.security[0].arn
  depends_on                    = [aws_s3_bucket_policy.trail, aws_kms_key.security]
}

# ---------------------------------------------------------------------------------------------------------------------
# GuardDuty: managed threat detection on CloudTrail, DNS and VPC flow logs (no agents to run).
# ---------------------------------------------------------------------------------------------------------------------
resource "aws_guardduty_detector" "main" {
  count                        = local.guardduty_on
  enable                       = true
  finding_publishing_frequency = "FIFTEEN_MINUTES"
}

# ---------------------------------------------------------------------------------------------------------------------
# AWS Config: records configuration changes and evaluates a few managed rules against them.
# ---------------------------------------------------------------------------------------------------------------------
resource "aws_iam_role" "config" {
  count = local.config_on
  name  = "rootslocker-aws-config"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "config.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = { StringEquals = { "aws:SourceAccount" = local.account_id } }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "config" {
  count      = local.config_on
  role       = aws_iam_role.config[0].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWS_ConfigRole"
}

resource "aws_iam_role_policy" "config_delivery" {
  count = local.config_on
  name  = "deliver-to-config-bucket"
  role  = aws_iam_role.config[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Action    = ["s3:PutObject", "s3:PutObjectAcl"]
        Resource  = "${aws_s3_bucket.audit["config"].arn}/AWSLogs/${local.account_id}/Config/*"
        Condition = { StringLike = { "s3:x-amz-acl" = "bucket-owner-full-control" } }
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetBucketAcl"]
        Resource = aws_s3_bucket.audit["config"].arn
      },
    ]
  })
}

resource "aws_config_configuration_recorder" "main" {
  count    = local.config_on
  name     = "default"
  role_arn = aws_iam_role.config[0].arn
  recording_group {
    all_supported                 = true
    include_global_resource_types = true
  }
}

resource "aws_config_delivery_channel" "main" {
  count          = local.config_on
  name           = "default"
  s3_bucket_name = aws_s3_bucket.audit["config"].id
  depends_on     = [aws_config_configuration_recorder.main, aws_s3_bucket_policy.config]
}

resource "aws_config_configuration_recorder_status" "main" {
  count      = local.config_on
  name       = aws_config_configuration_recorder.main[0].name
  is_enabled = true
  depends_on = [aws_config_delivery_channel.main]
}

# AWS-managed rules that map to the SOC 2 controls most likely to be asked about. The identifiers are AWS's; a typo would
# be rejected by AWS at apply time, not by `terraform validate`.
locals {
  config_rules = local.config_on == 1 ? toset([
    "CLOUD_TRAIL_ENABLED",
    "GUARDDUTY_ENABLED_CENTRALIZED",
    "ROOT_ACCOUNT_MFA_ENABLED",
    "IAM_USER_MFA_ENABLED",
    "S3_BUCKET_PUBLIC_READ_PROHIBITED",
    "S3_BUCKET_PUBLIC_WRITE_PROHIBITED",
    "S3_BUCKET_SSL_REQUESTS_ONLY",
    "S3_BUCKET_VERSIONING_ENABLED",
    "DYNAMODB_PITR_ENABLED",
    "CMK_BACKING_KEY_ROTATION_ENABLED",
  ]) : toset([])
}

resource "aws_config_config_rule" "managed" {
  for_each = local.config_rules
  name     = "rootslocker-${lower(replace(each.value, "_", "-"))}"
  source {
    owner             = "AWS"
    source_identifier = each.value
  }
  depends_on = [aws_config_configuration_recorder_status.main]
}

# ---------------------------------------------------------------------------------------------------------------------
# Alerts: GuardDuty findings (medium and above) and Config rules turning NON_COMPLIANT, e-mailed through SNS.
# Each address must confirm the subscription e-mail AWS sends.
# ---------------------------------------------------------------------------------------------------------------------
resource "aws_sns_topic" "security" {
  count             = local.alerts_on
  name              = "rootslocker-security-alerts"
  kms_master_key_id = aws_kms_key.security[0].arn
}

resource "aws_sns_topic_subscription" "security_email" {
  for_each  = local.alerts_on == 1 ? toset(var.security_alert_emails) : toset([])
  topic_arn = aws_sns_topic.security[0].arn
  protocol  = "email"
  endpoint  = each.value
}

resource "aws_cloudwatch_event_rule" "guardduty" {
  count       = local.guardduty_on
  name        = "rootslocker-guardduty-findings"
  description = "GuardDuty findings of medium severity or higher"
  event_pattern = jsonencode({
    source        = ["aws.guardduty"]
    "detail-type" = ["GuardDuty Finding"]
    detail        = { severity = [{ numeric = [">=", 4] }] }
  })
}

resource "aws_cloudwatch_event_rule" "config" {
  count       = local.config_on
  name        = "rootslocker-config-noncompliant"
  description = "An AWS Config rule evaluated a resource as NON_COMPLIANT"
  event_pattern = jsonencode({
    source        = ["aws.config"]
    "detail-type" = ["Config Rules Compliance Change"]
    detail        = { newEvaluationResult = { complianceType = ["NON_COMPLIANT"] } }
  })
}

resource "aws_cloudwatch_event_target" "security" {
  for_each = merge(
    local.guardduty_on == 1 ? { guardduty = aws_cloudwatch_event_rule.guardduty[0].name } : {},
    local.config_on == 1 ? { config = aws_cloudwatch_event_rule.config[0].name } : {},
  )
  rule = each.value
  arn  = aws_sns_topic.security[0].arn
}

data "aws_iam_policy_document" "security_topic" {
  count = local.alerts_on
  statement {
    sid       = "AllowEventBridgePublish"
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.security[0].arn]
    principals {
      type        = "Service"
      identifiers = ["events.amazonaws.com"]
    }
  }
}

resource "aws_sns_topic_policy" "security" {
  count  = local.alerts_on
  arn    = aws_sns_topic.security[0].arn
  policy = data.aws_iam_policy_document.security_topic[0].json
}

variable "enable_security_baseline" {
  type        = bool
  default     = false
  description = "Create the account-level CloudTrail, GuardDuty, AWS Config and alerting (security.tf). Off by default: they bill per use and an AWS Organization may already provide them."
}

variable "enable_cloudtrail" {
  type        = bool
  default     = true
  description = "With enable_security_baseline: create the CloudTrail trail and its log bucket. Turn off if the account or AWS Organization already has a multi-region trail."
}

variable "enable_guardduty" {
  type        = bool
  default     = true
  description = "With enable_security_baseline: enable GuardDuty in var.region and alert on its findings. Turn off if it is already enabled (for example by the Organization)."
}

variable "enable_config" {
  type        = bool
  default     = true
  description = "With enable_security_baseline: record configuration with AWS Config and evaluate the managed rules. Turn off if a Config recorder already exists in var.region."
}

variable "security_alert_emails" {
  type        = list(string)
  default     = []
  description = "E-mail addresses for GuardDuty and AWS Config alerts. Each must confirm the subscription e-mail."
}

variable "security_log_retention_days" {
  type        = number
  default     = 365
  description = "Days to keep CloudTrail and AWS Config logs. SOC 2 auditors typically expect about a year."
  validation {
    condition     = var.security_log_retention_days >= 90
    error_message = "Keep audit logs for at least 90 days."
  }
}

output "audit_log_buckets" {
  description = "CloudTrail and AWS Config log buckets (empty until the baseline is enabled)."
  value       = { for k, b in aws_s3_bucket.audit : k => b.bucket }
}

output "security_alert_topic_arn" {
  value = local.alerts_on == 1 ? aws_sns_topic.security[0].arn : null
}
