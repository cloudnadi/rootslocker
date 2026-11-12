# One-time bootstrap per AWS account: remote state bucket, lock table, and a GitHub Actions
# OIDC deploy role (no long-lived AWS keys in GitHub). Use SEPARATE AWS accounts for production and
# non-production.
#
# The first apply has to use local state (the bucket does not exist yet). Straight after it, MOVE this
# directory's state into the bucket it just created (backend.tf.example, docs/terraform-state.md), so it
# can never be lost with a laptop. The state bucket, KMS key, lock table and OIDC provider are protected
# with prevent_destroy: they hold the state of every environment.

terraform {
  required_version = ">= 1.6"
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

# Deployment needs broad infrastructure permissions; scope further once the stack settles.
resource "aws_iam_role_policy_attachment" "deploy" {
  for_each   = aws_iam_role.deploy
  role       = each.value.name
  policy_arn = "arn:aws:iam::aws:policy/PowerUserAccess"
}

resource "aws_iam_role_policy" "deploy_iam" {
  for_each = aws_iam_role.deploy
  name     = "manage-rootslocker-roles"
  role     = each.value.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["iam:*Role*", "iam:*OpenIDConnect*", "iam:PassRole"]
      Resource = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/rootslocker-*"
    }]
  })
}

# The public DNS zone every environment's records (web, api, mail) are created in. The stacks look it up by name,
# so it must exist in the account before the first environment apply. Off by default: create it here only if the
# account has no zone for the domain yet (a second zone for the same name gets different name servers and breaks the lookup).
resource "aws_route53_zone" "main" {
  count   = var.create_hosted_zone ? 1 : 0
  name    = var.hosted_zone_name
  comment = "ROOTSLOCKER public zone, managed by infrastructure/bootstrap"
  lifecycle {
    prevent_destroy = true
  }
}

variable "create_hosted_zone" {
  type        = bool
  default     = false
  description = "Create the public hosted zone for hosted_zone_name in this account. If a zone already exists, import it instead (docs/terraform-state.md)."
}
variable "hosted_zone_name" {
  type    = string
  default = "rootslocker.com"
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
output "hosted_zone_id" { value = one(aws_route53_zone.main[*].zone_id) }
# Point the domain at these at the registrar (or Route 53 Domains) once; until then the records do not resolve.
output "hosted_zone_name_servers" { value = one(aws_route53_zone.main[*].name_servers) }
output "state_kms_key_arn" { value = aws_kms_key.state.arn }
output "deploy_role_arns" { value = { for k, r in aws_iam_role.deploy : k => r.arn } }
