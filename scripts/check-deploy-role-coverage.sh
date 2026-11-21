#!/usr/bin/env bash
# Checks that the GitHub deploy role (infrastructure/bootstrap/main.tf, resource "aws_iam_role_policy" "deploy_services") allows every
# AWS service that the environment Terraform (infrastructure/envs, stack and modules) creates or reads. The deploy role is limited to a
# list of services instead of PowerUserAccess, so a module that starts using a new service fails at deploy time with AccessDenied
# unless the service is added to that list. This catches it in CI (or locally) before that happens.
#
#   scripts/check-deploy-role-coverage.sh
#
# It maps each Terraform resource/data type to its IAM service prefix (a table below) and compares with the allowed prefixes. A type it
# does not know is an error: add it to the table (and, if it is a new service, to the deploy role). It checks service-level
# coverage only, not individual actions. IAM itself is limited to rootslocker-* roles by a separate statement.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BOOT="$ROOT/infrastructure/bootstrap/main.tf"

# Service prefixes allowed by the deploy_services policy.
allowed="$(awk '/resource "aws_iam_role_policy" "deploy_services"/{f=1} f{print} f&&/^}/{exit}' "$BOOT" | grep -oE '"[a-z0-9-]+:\*"' | tr -d '"' | sed 's/:\*//' | sort -u)"
[ -n "$allowed" ] || { echo "ERROR: could not find the deploy_services policy in $BOOT" >&2; exit 2; }

# Terraform type -> IAM service prefix. "-" means no AWS permission is needed (local or provider-internal).
service_of() {
  case "$1" in
    aws_acm_*) echo acm ;;
    aws_apigatewayv2_*|aws_api_gateway_*) echo apigateway ;;
    aws_cloudfront_*) echo cloudfront ;;
    aws_cloudwatch_dashboard|aws_cloudwatch_metric_alarm) echo cloudwatch ;;
    aws_cloudwatch_log_*) echo logs ;;
    aws_cloudwatch_event_*) echo events ;;
    aws_cognito_*) echo cognito-idp ;;
    aws_dynamodb_*) echo dynamodb ;;
    aws_iam_policy_document|aws_region|aws_caller_identity|aws_partition|archive_file|random_*) echo - ;;
    aws_iam_*) echo iam ;;
    aws_kms_*) echo kms ;;
    aws_lambda_*) echo lambda ;;
    aws_route53_*) echo route53 ;;
    aws_s3_*) echo s3 ;;
    aws_secretsmanager_*) echo secretsmanager ;;
    aws_sesv2_*|aws_ses_*) echo ses ;;
    aws_sns_*) echo sns ;;
    aws_sqs_*) echo sqs ;;
    aws_wafv2_*) echo wafv2 ;;
    *) echo "?" ;;
  esac
}

types="$(grep -rhoE '^(resource|data) "[a-z0-9_]+"' "$ROOT/infrastructure/envs" "$ROOT/infrastructure/stack" "$ROOT/infrastructure/modules" --include='*.tf' | sed -E 's/^(resource|data) "(.*)"/\2/' | sort -u)"

missing=""; unknown=""; count=0
for t in $types; do
  count=$((count + 1))
  svc="$(service_of "$t")"
  case "$svc" in
    "-") ;;
    "?") unknown="$unknown $t" ;;
    iam) ;; # covered by the role-scoped IAM statement
    *) printf '%s\n' "$allowed" | grep -qx "$svc" || missing="$missing $svc($t)" ;;
  esac
done

echo "Checked $count Terraform resource and data types against the deploy role's services: $(printf '%s' "$allowed" | tr '\n' ' ')"
status=0
if [ -n "$unknown" ]; then
  echo "ERROR: no service mapping for:$unknown" >&2
  echo "       Add it to service_of() in scripts/check-deploy-role-coverage.sh (and to the deploy role if it is a new service)." >&2
  status=1
fi
if [ -n "$missing" ]; then
  echo "ERROR: the deploy role does not allow these services:$missing" >&2
  echo "       Add \"<service>:*\" to the deploy_services policy in infrastructure/bootstrap/main.tf and apply the bootstrap." >&2
  status=1
fi
[ "$status" -ne 0 ] || echo "OK: every service the environment Terraform uses is allowed by the deploy role."
exit "$status"
