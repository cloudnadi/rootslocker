#!/usr/bin/env bash
# Rehearses a DynamoDB point-in-time restore for one environment and prints the record an auditor wants (docs/disaster-recovery.md).
#
#   scripts/restore-test.sh staging                       # dry run: checks point-in-time recovery, shows what would happen, changes nothing
#   scripts/restore-test.sh staging --run                 # restore to a NEW table, verify it, time it, delete it
#   scripts/restore-test.sh staging --run --keep          # ... but keep the restored table for inspection
#   scripts/restore-test.sh staging --run --time 2026-11-20T06:00:00Z    # restore to a chosen moment (default: the latest restorable time)
#
# It never writes to the source table: a point-in-time restore only reads from it. The only thing it ever deletes is the temporary
# table it created itself (named <table>-restore-test-<timestamp>). Production is refused unless you pass --allow-production, because
# counting items reads the whole table.
#
# Needs: AWS CLI v2, logged in to the account that holds the environment (the deploy role or an admin). Environment: AWS_REGION
# (default ap-south-1), TABLE (default rootslocker-<env>-main).
set -euo pipefail

ENV_NAME="${1:-}"; shift || true
run=false; keep=false; restore_time=""; allow_prod=false
while [ $# -gt 0 ]; do
  case "$1" in
    --run) run=true ;;
    --keep) keep=true ;;
    --time) restore_time="${2:-}"; shift ;;
    --allow-production) allow_prod=true ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

die() { echo "ERROR: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

case "$ENV_NAME" in
  dev|staging) ;;
  production) $allow_prod || die "Refusing production without --allow-production (counting items reads the whole table)." ;;
  *) die "Usage: $0 <dev|staging|production> [--run] [--keep] [--time <ISO-8601>] [--allow-production]" ;;
esac
command -v aws >/dev/null || die "the AWS CLI is not installed"

REGION="${AWS_REGION:-ap-south-1}"
SOURCE="${TABLE:-rootslocker-$ENV_NAME-main}"
aws_() { aws --region "$REGION" "$@"; }

step "Preflight"
ACCOUNT="$(aws_ sts get-caller-identity --query Account --output text)" || die "AWS credentials are not working"
echo "Account $ACCOUNT, region $REGION, source table $SOURCE"
aws_ dynamodb describe-table --table-name "$SOURCE" --query 'Table.TableStatus' --output text >/dev/null 2>&1 || die "Table $SOURCE not found in this account and region."

pitr="$(aws_ dynamodb describe-continuous-backups --table-name "$SOURCE" --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.PointInTimeRecoveryStatus' --output text)"
[ "$pitr" = "ENABLED" ] || die "Point-in-time recovery is $pitr on $SOURCE; there is nothing to restore from."
earliest="$(aws_ dynamodb describe-continuous-backups --table-name "$SOURCE" --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.EarliestRestorableDateTime' --output text)"
latest="$(aws_ dynamodb describe-continuous-backups --table-name "$SOURCE" --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.LatestRestorableDateTime' --output text)"
echo "Point-in-time recovery: ENABLED, restorable from $earliest to $latest"
kms_key="$(aws_ dynamodb describe-table --table-name "$SOURCE" --query 'Table.SSEDescription.KMSMasterKeyArn' --output text 2>/dev/null || true)"
[ "$kms_key" = "None" ] && kms_key=""
[ -z "$kms_key" ] || echo "Source table is encrypted with $kms_key (the restored table will use the same key)."

stamp="$(date -u +%Y%m%d%H%M%S)"
TARGET="$SOURCE-restore-test-$stamp"
when="${restore_time:-latest restorable time}"

if ! $run; then
  echo
  echo "DRY RUN: would restore $SOURCE as of $when into the new table $TARGET, verify it, and $($keep && echo keep it || echo delete it)."
  echo "Re-run with --run to do it."
  exit 0
fi

step "Counting items in the source table"
src_count="$(aws_ dynamodb scan --table-name "$SOURCE" --select COUNT --query 'Count' --output text)"
echo "Source items: $src_count"

step "Restoring into $TARGET"
args=(dynamodb restore-table-to-point-in-time --source-table-name "$SOURCE" --target-table-name "$TARGET")
if [ -n "$restore_time" ]; then args+=(--restore-date-time "$restore_time"); else args+=(--use-latest-restorable-time); fi
[ -z "$kms_key" ] || args+=(--sse-specification-override "Enabled=true,SSEType=KMS,KMSMasterKeyId=$kms_key")
started="$(date +%s)"
aws_ "${args[@]}" --query 'TableDescription.TableStatus' --output text >/dev/null || die "The restore request failed; nothing was created."
echo "Restore requested. Waiting for the table to become ACTIVE (the clock is the measured recovery time)..."
status=""
for _ in $(seq 1 720); do
  status="$(aws_ dynamodb describe-table --table-name "$TARGET" --query 'Table.TableStatus' --output text 2>/dev/null || echo PENDING)"
  [ "$status" = "ACTIVE" ] && break
  sleep 5
done
elapsed=$(( $(date +%s) - started ))
if [ "$status" != "ACTIVE" ]; then
  echo "The restored table is not ACTIVE after 1 hour (status: $status). It was left in place; delete it with:" >&2
  echo "  aws dynamodb delete-table --region $REGION --table-name $TARGET" >&2
  exit 1
fi

step "Verifying the restored table"
dst_count="$(aws_ dynamodb scan --table-name "$TARGET" --select COUNT --query 'Count' --output text)"
echo "Restored items: $dst_count (source now: $src_count)"
sample="$(aws_ dynamodb scan --table-name "$TARGET" --limit 1 --query 'length(Items)' --output text)"
verdict="PASS"
[ "$sample" != "0" ] || [ "$dst_count" = "0" ] || verdict="FAIL (could not read an item)"
diff=$(( src_count > dst_count ? src_count - dst_count : dst_count - src_count ))
# More than 5% (and more than 10 items) apart is not explained by writes since the restore moment.
if [ "$diff" -gt 10 ] && [ $(( diff * 20 )) -gt "$src_count" ]; then verdict="FAIL (item counts differ by more than 5%)"; fi
echo "Difference: $diff item(s). Writes made since the restore moment explain a small difference; a large one does not."

if $keep; then
  echo "Keeping $TARGET. Delete it when you are done: aws dynamodb delete-table --region $REGION --table-name $TARGET"
  deleted="no (kept for inspection)"
else
  case "$TARGET" in *-restore-test-*) ;; *) die "Refusing to delete a table that is not a restore-test table: $TARGET" ;; esac
  aws_ dynamodb delete-table --table-name "$TARGET" --query 'TableDescription.TableStatus' --output text >/dev/null
  deleted="yes"
fi

step "Record for docs/disaster-recovery.md (restore test)"
cat <<EOF
- Date: $(date -u +%Y-%m-%d), environment: $ENV_NAME, run by: $(whoami)
- Source table: $SOURCE; restored to: $when
- Time from the restore command to an ACTIVE table (measured RTO): ${elapsed}s
- Checked: item count $dst_count restored vs $src_count in the source (difference $diff), one item read back. Result: $verdict
- Restored table deleted: $deleted
- Problems found: (fill in)
EOF
[ "$verdict" = "PASS" ] || exit 1
