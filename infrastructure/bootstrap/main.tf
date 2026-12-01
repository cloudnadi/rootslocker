# One-time bootstrap per AWS account: remote state bucket, lock table, and a GitHub Actions
# OIDC deploy role (no long-lived AWS keys in GitHub). Use SEPARATE AWS accounts for production and
# non-production.
#
# The first apply has to use local state (the bucket does not exist yet). Straight after it, MOVE this
# directory's state into the bucket it just created (backend.tf.example, docs/terraform-state.md), so it
# can never be lost with a laptop. The state bucket, KMS key, lock table and OIDC provider are protected
# with prevent_destroy: they hold the state of every environment.

terraform {
  required_version = ">= 1.11" # S3 native state locking (use_lockfile) is stable from 1.11
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.70"
    }
  }
}

provider "aws" {
  region = var.region
}

# DNSSEC signing keys must live in us-east-1, whatever region the rest of the bootstrap uses.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

data "aws_caller_identity" "current" {}

resource "aws_s3_bucket" "state" {
  bucket = "rootslocker-terraform-state-${data.aws_caller_identity.current.account_id}"
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_kms_key" "state" {
  description             = "ROOTSLOCKER Terraform state encryption"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_kms_alias" "state" {
  name          = "alias/rootslocker-terraform-state"
  target_key_id = aws_kms_key.state.key_id
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.state.arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_dynamodb_table" "locks" {
  name         = "rootslocker-terraform-locks"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "LockID"
  server_side_encryption {
    enabled     = true
    kms_key_arn = aws_kms_key.state.arn
  }
  attribute {
    name = "LockID"
    type = "S"
  }
  point_in_time_recovery {
    enabled = true
  }
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_iam_openid_connect_provider" "github" {
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = ["6938fd4d98bab03faadb97b34396831e3780aea1"]
  lifecycle {
    prevent_destroy = true
  }
}

# One role per GitHub environment; production can only be assumed from the
# `production` GitHub environment (which requires manual approval).
resource "aws_iam_role" "deploy" {
  for_each = toset(var.environments)
  name     = "rootslocker-github-deploy-${each.value}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          # A list means "any of" — the deploy environment or its read-only-in-practice plan environment, in the
          # plain subject format and in the format GitHub uses when the owner and repository IDs are part of the subject
          # (repo:owner@ownerId/name@repoId:...). The IDs make the subject immutable, so a renamed or recreated
          # repository cannot assume the role.
          "token.actions.githubusercontent.com:sub" = flatten([
            for env in [each.value, "${each.value}-plan"] : [
              "repo:${var.github_repository}:environment:${env}",
              "repo:${local.github_owner}@${var.github_owner_id}/${local.github_name}@${var.github_repository_id}:environment:${env}",
            ]
          ])
        }
      }
    }]
  })
}

# The deploy role may manage only the AWS services the stacks use (envs/*, stack, modules/*) plus the state bucket and
# lock table, instead of PowerUserAccess (which also allows EC2, RDS, ECS and the rest of the account). Add a service
# here when a new module needs one; a missing action shows up as AccessDenied in the deploy or plan job. IAM is limited
# to rootslocker-* roles by the separate statement below. This is service-level, not resource-level: resource-level
# scoping needs every ARN pattern verified against a real apply, which is a follow-up.
resource "aws_iam_role_policy" "deploy_services" {
  for_each = aws_iam_role.deploy
  name     = "manage-rootslocker-services"
  role     = each.value.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "s3:*", "dynamodb:*", "lambda:*", "apigateway:*", "cloudfront:*", "wafv2:*", "acm:*", "route53:*",
        "cognito-idp:*", "ses:*", "sqs:*", "sns:*", "kms:*", "secretsmanager:*", "events:*", "logs:*", "cloudwatch:*",
        "tag:*", "iam:CreateServiceLinkedRole",
      ]
      Resource = "*"
    }]
  })
}

# ---------------------------------------------------------------------------------------------------------------------
# Permissions boundary for the roles the stacks create (security audit 2026-12-01, F4).
#
# Without it the deploy role, which may manage any rootslocker-* role, could create a role with an administrator policy
# and use it: anyone able to run the deploy workflow could take over the account. With enforce_permissions_boundary on,
# the deploy role may only create or change roles that carry this boundary, cannot remove it, and cannot touch the
# deploy and AWS Config roles. A bounded role can never do more than the boundary allows, whatever policy is attached,
# and the boundary allows no IAM, STS or other account-level actions.
#
# Rollout (docs/security-audit-2026-12-01.md, "F4 rollout"), in this order:
#   1. apply this stack as it is: creates the boundary policy, changes nothing else;
#   2. set use_permissions_boundary = true for each environment and deploy it: the Lambda roles get the boundary;
#   3. set enforce_permissions_boundary = true here and apply: the deploy role is restricted.
# ---------------------------------------------------------------------------------------------------------------------
locals {
  workload_boundary_name = "rootslocker-workload-boundary"
  workload_boundary_arn  = "arn:aws:iam::${local.account_id}:policy/${local.workload_boundary_name}"
  rootslocker_roles      = "arn:aws:iam::${local.account_id}:role/rootslocker-*"
  # Roles this stack manages by hand: the deploy workflow must never change them (or itself).
  protected_roles = [
    "arn:aws:iam::${local.account_id}:role/rootslocker-github-deploy-*",
    "arn:aws:iam::${local.account_id}:role/rootslocker-aws-config",
  ]
}

variable "enforce_permissions_boundary" {
  description = "Restrict the deploy role to roles that carry the workload permissions boundary. Turn on only after every environment has been deployed with use_permissions_boundary = true (see the rollout above)."
  type        = bool
  default     = true
}

# The most any workload (Lambda) role may ever do: the services the functions use, nothing account-level. Each role's
# own policy (modules/lambda) stays the real, narrower limit; this is the ceiling if a role policy is ever too broad.
resource "aws_iam_policy" "workload_boundary" {
  name        = local.workload_boundary_name
  description = "Permissions boundary for ROOTSLOCKER workload roles (Lambda): no IAM, STS or account-level actions."
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "WorkloadServices"
        Effect = "Allow"
        Action = [
          "logs:CreateLogStream", "logs:PutLogEvents",
          "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:ConditionCheckItem",
          "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:BatchWriteItem",
          "s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket",
          "kms:Decrypt", "kms:Encrypt", "kms:GenerateDataKey",
          "ses:SendEmail", "ses:SendRawEmail",
          "sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes", "sqs:ChangeMessageVisibility",
          "cognito-idp:Admin*", "cognito-idp:ListUsers", "cognito-idp:ListUsersInGroup",
          "xray:PutTraceSegments", "xray:PutTelemetryRecords",
        ]
        Resource = "*"
      },
      {
        Sid      = "OwnSecretsOnly"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = "arn:aws:secretsmanager:*:${local.account_id}:secret:rootslocker-*"
      },
    ]
  })
}

resource "aws_iam_role_policy" "deploy_iam" {
  for_each = aws_iam_role.deploy
  name     = "manage-rootslocker-roles"
  role     = each.value.id
  # Each branch is encoded separately: the two statement lists have different shapes, which a conditional can't unify.
  policy = var.enforce_permissions_boundary ? jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadRoles"
        Effect   = "Allow"
        Action   = ["iam:GetRole", "iam:GetRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:ListRoleTags", "iam:ListInstanceProfilesForRole"]
        Resource = local.rootslocker_roles
      },
      {
        # Creating a role, or changing what it may do, is allowed only when the role has the workload boundary.
        Sid       = "ChangeBoundedRolesOnly"
        Effect    = "Allow"
        Action    = ["iam:CreateRole", "iam:PutRolePermissionsBoundary", "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy"]
        Resource  = local.rootslocker_roles
        Condition = { StringEquals = { "iam:PermissionsBoundary" = local.workload_boundary_arn } }
      },
      {
        # These cannot grant permissions (a bounded role stays bounded); roles may only be handed to Lambda.
        Sid      = "ManageRoleMetadata"
        Effect   = "Allow"
        Action   = ["iam:DeleteRole", "iam:UpdateRole", "iam:UpdateRoleDescription", "iam:UpdateAssumeRolePolicy", "iam:TagRole", "iam:UntagRole"]
        Resource = local.rootslocker_roles
      },
      {
        Sid       = "PassRolesToLambdaOnly"
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = local.rootslocker_roles
        Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } }
      },
      {
        Sid      = "NeverRemoveTheBoundary"
        Effect   = "Deny"
        Action   = "iam:DeleteRolePermissionsBoundary"
        Resource = "*"
      },
      {
        Sid       = "NeverChangeDeployOrConfigRoles"
        Effect    = "Deny"
        NotAction = ["iam:Get*", "iam:List*"]
        Resource  = local.protected_roles
      },
    ]
    }) : jsonencode({
    Version = "2012-10-17"
    Statement = [
      # Before the rollout (and until step 3): unchanged.
      {
        Effect   = "Allow"
        Action   = ["iam:*Role*", "iam:*OpenIDConnect*", "iam:PassRole"]
        Resource = local.rootslocker_roles
      },
    ]
  })
}

output "workload_boundary_arn" {
  description = "Permissions boundary for workload roles; the environments use it when use_permissions_boundary = true."
  value       = aws_iam_policy.workload_boundary.arn
}

# Public DNS zones for the account, one per name in hosted_zone_names (for example the root domain, or the subdomains this
# account serves). The stacks look their zone up by name, so it must exist in the account before the first environment
# apply. Empty by default: only list a name here if the account has no public zone for it yet (a second zone for the same
# name gets different name servers and breaks the lookup; import an existing zone instead, docs/terraform-state.md).
resource "aws_route53_zone" "main" {
  for_each = toset(var.hosted_zone_names)
  name     = each.value
  comment  = "ROOTSLOCKER public zone, managed by infrastructure/bootstrap"
  lifecycle {
    prevent_destroy = true
  }
}

variable "hosted_zone_names" {
  type        = list(string)
  default     = []
  description = "Public hosted zones to create in this account, e.g. [\"rootslocker.com\"] or [\"dev.rootslocker.com\", \"stg.rootslocker.com\"]."
  validation {
    condition     = alltrue([for n in var.hosted_zone_names : can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", n))])
    error_message = "Each hosted zone name must be a lowercase domain without a trailing dot, for example rootslocker.com."
  }
  validation {
    condition     = length(var.hosted_zone_names) == length(distinct(var.hosted_zone_names))
    error_message = "hosted_zone_names must not contain the same name twice."
  }
}

# DNSSEC for zones created above (opt in per zone; see docs/dns.md before turning it on). Signing is harmless on its own, but
# once the DS record is published at the registrar a wrong or missing key makes the domain fail to resolve for validating
# resolvers. The KMS key and the signing setup are therefore protected with prevent_destroy: to switch DNSSEC off, remove the DS
# record at the registrar, wait for its TTL, then remove prevent_destroy and the zone from dnssec_zone_names.
resource "aws_kms_key" "dnssec" {
  for_each                 = toset(var.dnssec_zone_names)
  provider                 = aws.us_east_1
  description              = "ROOTSLOCKER DNSSEC key signing key for ${each.value}"
  customer_master_key_spec = "ECC_NIST_P256"
  key_usage                = "SIGN_VERIFY"
  deletion_window_in_days  = 30
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "Account administration"
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action    = "kms:*"
        Resource  = "*"
      },
      {
        Sid       = "Route 53 DNSSEC signing"
        Effect    = "Allow"
        Principal = { Service = "dnssec-route53.amazonaws.com" }
        Action    = ["kms:DescribeKey", "kms:GetPublicKey", "kms:Sign"]
        Resource  = "*"
        Condition = {
          StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id }
          ArnLike      = { "aws:SourceArn" = "arn:aws:route53:::hostedzone/*" }
        }
      },
      {
        Sid       = "Route 53 DNSSEC grants"
        Effect    = "Allow"
        Principal = { Service = "dnssec-route53.amazonaws.com" }
        Action    = "kms:CreateGrant"
        Resource  = "*"
        Condition = { Bool = { "kms:GrantIsForAWSResource" = "true" } }
      },
    ]
  })
  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = contains(var.hosted_zone_names, each.value)
      error_message = "dnssec_zone_names lists ${each.value}, which is not in hosted_zone_names: DNSSEC is only set up for zones this bootstrap creates."
    }
  }
}

resource "aws_kms_alias" "dnssec" {
  for_each      = aws_kms_key.dnssec
  provider      = aws.us_east_1
  name          = "alias/rootslocker-dnssec-${replace(each.key, ".", "-")}"
  target_key_id = each.value.key_id
}

resource "aws_route53_key_signing_key" "main" {
  for_each                   = aws_kms_key.dnssec
  hosted_zone_id             = aws_route53_zone.main[each.key].zone_id
  key_management_service_arn = each.value.arn
  name                       = "rootslocker-${replace(each.key, ".", "-")}"
  status                     = "ACTIVE"
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_route53_hosted_zone_dnssec" "main" {
  for_each       = aws_route53_key_signing_key.main
  hosted_zone_id = aws_route53_zone.main[each.key].zone_id
  signing_status = "SIGNING"
  lifecycle {
    prevent_destroy = true
  }
}

variable "dnssec_zone_names" {
  type        = list(string)
  default     = []
  description = "Zones from hosted_zone_names to sign with DNSSEC. Empty by default. After applying, publish the DS record (output dnssec_ds_records) at the registrar: until you do, nothing validates and nothing breaks."
}

variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "github_repository" {
  type    = string
  default = "cloudnadi/rootslocker"
}
# From the "Show OIDC claims" step of the deploy workflow: `sub` = repo:cloudnadi@<owner id>/rootslocker@<repo id>:environment:dev
variable "github_owner_id" {
  type    = string
  default = "311065292"
}
variable "github_repository_id" {
  type    = string
  default = "1390082824"
}
locals {
  github_owner = split("/", var.github_repository)[0]
  github_name  = split("/", var.github_repository)[1]
}
variable "environments" {
  type    = list(string)
  default = ["dev", "staging"]
}

output "state_bucket" { value = aws_s3_bucket.state.bucket }
output "lock_table" { value = aws_dynamodb_table.locks.name }
# One entry per zone. Point each domain (or delegate each subdomain from its parent zone) at its name servers once; until
# then the records do not resolve.
output "hosted_zone_ids" { value = { for name, z in aws_route53_zone.main : name => z.zone_id } }
output "hosted_zone_name_servers" { value = { for name, z in aws_route53_zone.main : name => z.name_servers } }
# What to publish at the registrar (or Route 53 Domains) for each signed zone. Publish it ONLY after checking the zone signs
# correctly (docs/dns.md), and keep it matching: a wrong DS makes the domain fail for validating resolvers.
output "dnssec_ds_records" {
  value = { for name, k in aws_route53_key_signing_key.main : name => {
    ds_record      = k.ds_record
    key_tag        = k.key_tag
    algorithm      = k.signing_algorithm_mnemonic
    algorithm_type = k.signing_algorithm_type
    digest_type    = k.digest_algorithm_type
    digest         = k.digest_value
    public_key     = k.public_key
    dnskey_record  = k.dnskey_record
  } }
}
output "state_kms_key_arn" { value = aws_kms_key.state.arn }
output "deploy_role_arns" { value = { for k, r in aws_iam_role.deploy : k => r.arn } }
