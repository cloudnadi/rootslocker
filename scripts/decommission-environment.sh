#!/usr/bin/env bash
# Fully decommissions ONE environment (dev or staging): the frontend (web bucket, CloudFront cache) and all infra
# (everything in infrastructure/envs/<env>: KMS key, DynamoDB table, S3 buckets, Cognito pools, Lambdas, API Gateway,
# CloudFront, WAF, ACM cert, SES identity, Route 53 records, secrets, alarms, logs).
#
#   scripts/decommission-environment.sh <dev|staging>              # dry run: shows what would be destroyed, changes nothing
#   scripts/decommission-environment.sh <dev|staging> --destroy    # really destroy (asks you to type the environment name)
#
# Options (with --destroy):
#   --no-backup      skip the DynamoDB on-demand backup taken before the table is deleted (default: take one)
#   --purge-state    also delete the environment's Terraform state (all versions) and its lock-table checksum afterwards
#   --yes            do not prompt; still requires --confirm <env>   (for CI)
#   --confirm <env>  the environment name, repeated, for non-interactive use
#
# Production is refused on purpose: its table and Cognito pools have deletion protection, its secrets have a recovery
# window and its upload/log buckets are not force-destroyed. Decommission production by hand, step by step.
#
# Needs: AWS CLI (logged in to the account that holds the environment), Terraform >= 1.6, Node (only if backend/dist is
# missing: the Lambda bundles must exist for Terraform to read the stack). Uses the committed
# infrastructure/envs/<env>/backend.hcl and terraform.tfvars; override with BACKEND_HCL / TF_VARS_FILE.
set -euo pipefail

ENV_NAME="${1:-}"; shift || true
destroy=false; backup=true; purge_state=false; assume_yes=false; confirm=""
while [ $# -gt 0 ]; do
  case "$1" in
    --destroy) destroy=true ;;
    --no-backup) backup=false ;;
    --purge-state) purge_state=true ;;
    --yes) assume_yes=true ;;
    --confirm) confirm="${2:-}"; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

die() { echo "ERROR: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

case "$ENV_NAME" in
  dev|staging) ;;
  production) die "Refusing to decommission production with this script (deletion protection, secret recovery windows and non-force-destroy buckets are on). Do it manually and deliberately." ;;
  *) die "Usage: $0 <dev|staging> [--destroy] [--no-backup] [--purge-state]" ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TF_DIR="$ROOT/infrastructure/envs/$ENV_NAME"
BACKEND_HCL="${BACKEND_HCL:-$TF_DIR/backend.hcl}"
TF_VARS_FILE="${TF_VARS_FILE:-$TF_DIR/terraform.tfvars}"
REGION="${AWS_REGION:-ap-south-1}"
PREFIX="rootslocker-$ENV_NAME"

for tool in aws terraform; do command -v "$tool" >/dev/null || die "$tool is not installed"; done
[ -d "$TF_DIR" ] || die "No such environment folder: $TF_DIR"
[ -f "$BACKEND_HCL" ] || die "Missing $BACKEND_HCL"
[ -f "$TF_VARS_FILE" ] || die "Missing $TF_VARS_FILE"

step "Preflight"
"$ROOT/scripts/check-backend-hcl.sh" "$ENV_NAME" "$BACKEND_HCL"
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)" || die "AWS credentials are not working"
STATE_BUCKET="$(sed -n -E 's/^[[:space:]]*bucket[[:space:]]*=[[:space:]]*"([^"]+)".*/\1/p' "$BACKEND_HCL" | head -1)"
LOCK_TABLE="$(sed -n -E 's/^[[:space:]]*dynamodb_table[[:space:]]*=[[:space:]]*"([^"]+)".*/\1/p' "$BACKEND_HCL" | head -1)"
STATE_KEY="rootslocker/$ENV_NAME/terraform.tfstate"
echo "AWS account $ACCOUNT, region $REGION, state s3://$STATE_BUCKET/$STATE_KEY"
case "$STATE_BUCKET" in *"$ACCOUNT"*) ;; *) die "State bucket does not belong to account $ACCOUNT: you are logged in to the wrong AWS account." ;; esac
aws s3api head-object --bucket "$STATE_BUCKET" --key "$STATE_KEY" >/dev/null 2>&1 || die "No Terraform state for '$ENV_NAME' at s3://$STATE_BUCKET/$STATE_KEY: nothing to decommission (or wrong account)."

# Terraform reads the Lambda bundles (archive_file) even to destroy; build them if absent.
if [ ! -d "$ROOT/backend/dist" ]; then
  step "backend/dist is missing: building the Lambda bundles (Terraform needs them to read the stack)"
  command -v npm >/dev/null || die "npm is needed to build backend/dist"
  (cd "$ROOT" && { [ -d node_modules ] || npm ci; } && npm run build --workspace backend)
fi

cd "$TF_DIR"
VARS_COPY="$(mktemp -d)/terraform.tfvars"
cp "$TF_VARS_FILE" "$VARS_COPY"
trap 'rm -rf "$(dirname "$VARS_COPY")"' EXIT
terraform init -input=false -backend-config="$BACKEND_HCL" >/dev/null
TFARGS=(-input=false -var-file="$VARS_COPY")

# Read what we need before anything is destroyed.
OUT_JSON="$(terraform output -json stack 2>/dev/null || echo '{}')"
get() { echo "$OUT_JSON" | python3 -c "import json,sys; print(json.load(sys.stdin).get('$1') or '')"; }
WEB_BUCKET="$(get web_bucket)"; WEB_DIST="$(get web_distribution_id)"; TABLE="$(get table_name)"; WEB_URL="$(get web_url)"

step "What will be destroyed (terraform plan -destroy)"
terraform plan -destroy "${TFARGS[@]}" -out="$(dirname "$VARS_COPY")/destroy.tfplan" | tail -n 25
echo
echo "Frontend : ${WEB_URL:-unknown}  (S3 bucket ${WEB_BUCKET:-unknown}, CloudFront ${WEB_DIST:-unknown})"
echo "Database : ${TABLE:-unknown}  (backup before delete: $backup)"

if ! $destroy; then
  echo
  echo "DRY RUN: nothing was changed. Re-run with --destroy to decommission '$ENV_NAME'."
  exit 0
fi

step "Confirmation"
echo "This permanently deletes ALL data and infrastructure of '$ENV_NAME' in account $ACCOUNT (customers, orders, uploads)."
if $assume_yes; then
  [ "$confirm" = "$ENV_NAME" ] || die "--yes needs --confirm $ENV_NAME"
else
  read -r -p "Type the environment name ($ENV_NAME) to continue: " typed
  [ "$typed" = "$ENV_NAME" ] || die "Confirmation did not match; nothing was changed."
fi

if $backup && [ -n "$TABLE" ]; then
  step "Backing up DynamoDB table $TABLE (on-demand backups survive table deletion)"
  backup_name="$PREFIX-final-$(date -u +%Y%m%dT%H%M%SZ)"
  backup_arn="$(aws dynamodb create-backup --region "$REGION" --table-name "$TABLE" --backup-name "$backup_name" --query BackupDetails.BackupArn --output text)" \
    || die "Backup failed; aborting before anything is destroyed (use --no-backup to skip)."
  echo "Backup started: $backup_arn"
  for _ in $(seq 1 60); do
    st="$(aws dynamodb describe-backup --region "$REGION" --backup-arn "$backup_arn" --query BackupDescription.BackupDetails.BackupStatus --output text)"
    [ "$st" = "AVAILABLE" ] && break; sleep 5
  done
  [ "${st:-}" = "AVAILABLE" ] || die "Backup not AVAILABLE after 5 minutes (status ${st:-?}); aborting."
  echo "Backup available: $backup_name"
fi

if [ -n "$WEB_BUCKET" ]; then
  step "Frontend: emptying web bucket s3://$WEB_BUCKET"
  aws s3 rm "s3://$WEB_BUCKET" --recursive --only-show-errors || echo "(bucket already gone or empty)"
fi
if [ -n "$WEB_DIST" ]; then
  step "Frontend: invalidating CloudFront $WEB_DIST"
  aws cloudfront create-invalidation --distribution-id "$WEB_DIST" --paths "/*" >/dev/null || echo "(distribution already gone)"
fi

step "Infra: terraform destroy (CloudFront takes several minutes to disable and delete)"
terraform apply "$(dirname "$VARS_COPY")/destroy.tfplan"

step "Verifying nothing is left (resources tagged Project=rootslocker, Environment=$ENV_NAME)"
left=0
for r in "$REGION" us-east-1; do
  arns="$(aws resourcegroupstaggingapi get-resources --region "$r" \
    --tag-filters Key=Project,Values=rootslocker Key=Environment,Values="$ENV_NAME" \
    --query 'ResourceTagMappingList[].ResourceARN' --output text 2>/dev/null || true)"
  if [ -n "$arns" ]; then
    left=1; echo "Still present in $r:"; printf '  %s\n' $arns
  fi
done
secrets="$(aws secretsmanager list-secrets --region "$REGION" --query "SecretList[?starts_with(Name, '$PREFIX/')].Name" --output text 2>/dev/null || true)"
[ -z "$secrets" ] || { left=1; echo "Secrets still present: $secrets"; }
[ "$left" -eq 0 ] && echo "Clean: no tagged resources remain." || echo "WARNING: leftovers above (KMS keys in a deletion window show as tagged until they are removed; that is expected)."

if $purge_state; then
  step "Purging Terraform state for $ENV_NAME"
  aws s3api list-object-versions --bucket "$STATE_BUCKET" --prefix "$STATE_KEY" --output json \
    --query '{Objects: [Versions, DeleteMarkers][][].{Key: Key, VersionId: VersionId}}' > "$(dirname "$VARS_COPY")/del.json"
  aws s3api delete-objects --bucket "$STATE_BUCKET" --delete "file://$(dirname "$VARS_COPY")/del.json" >/dev/null
  # The prefix above also covers the S3 lock file (<key>.tflock). Only an older backend.hcl still names a DynamoDB lock table.
  if [ -n "$LOCK_TABLE" ]; then
    aws dynamodb delete-item --region "$REGION" --table-name "$LOCK_TABLE" \
      --key "{\"LockID\":{\"S\":\"$STATE_BUCKET/$STATE_KEY-md5\"}}" >/dev/null || true
  fi
  echo "State removed."
fi

rm -rf "$ROOT/frontend/out" "$ROOT/frontend/.next" 2>/dev/null || true

cat <<EOF

'$ENV_NAME' is decommissioned. Manual follow-ups this script cannot do:
  1. GitHub: delete the '$ENV_NAME' and '$ENV_NAME-plan' environments (and their AWS_DEPLOY_ROLE_ARN / TF_BACKEND_HCL / TF_VARS variables).
  2. Remove '$ENV_NAME' from the workflows (deploy.yml, terraform-plan.yml) so CI stops targeting it.
  3. Bootstrap: drop '$ENV_NAME' from var.environments in infrastructure/bootstrap to delete its deploy role.
  4. If the hosted zone is delegated from a parent domain, remove the NS record at the registrar/parent zone.
  5. SES: delete leftover verified identities or sandbox requests if any were made by hand.
  6. Remove infrastructure/envs/$ENV_NAME from the repo once you're sure you won't recreate it.
  The final DynamoDB backup (if taken) is kept until you delete it: aws dynamodb list-backups --region $REGION --table-name ${TABLE:-<table>}
EOF
