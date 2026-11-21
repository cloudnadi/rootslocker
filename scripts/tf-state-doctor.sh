#!/usr/bin/env bash
# Reads an environment's Terraform state from S3 and the checksum Terraform keeps for it in DynamoDB, and tells you
# whether they agree. It changes nothing unless you pass --apply.
#
# Only relevant while a backend still uses a DynamoDB lock table (dynamodb_table). Environments that lock with an S3 lock file
# (use_lockfile) keep no checksum in DynamoDB, so there is nothing to compare; the state-restore steps in
# docs/terraform-state.md still apply.
#
#   scripts/tf-state-doctor.sh dev                 # report only
#   scripts/tf-state-doctor.sh dev --apply         # also repair a stale checksum (asks you to type the environment name)
#
# Environment: AWS_REGION (default ap-south-1), TF_STATE_BUCKET (default rootslocker-terraform-state-<your account id>),
# TF_LOCK_TABLE (default rootslocker-terraform-locks). Needs the AWS CLI, md5sum or md5, and python3.
#
# A stale checksum ("state data in S3 does not have the expected content") is repaired by writing the checksum of the
# CURRENT state into the lock table. Only do that after the report shows the latest state is the one you expect
# (recent date, the resources you know about). Refuses to repair while the state is locked (someone is applying).
set -euo pipefail

env_name="${1:-}"; apply=false; [ "${2:-}" = "--apply" ] && apply=true
[ -n "$env_name" ] || { echo "Usage: $0 <dev|staging|production> [--apply]" >&2; exit 2; }
region="${AWS_REGION:-ap-south-1}"
account="$(aws sts get-caller-identity --query Account --output text)"
bucket="${TF_STATE_BUCKET:-rootslocker-terraform-state-$account}"
table="${TF_LOCK_TABLE:-rootslocker-terraform-locks}"
key="rootslocker/$env_name/terraform.tfstate"
md5() { if command -v md5sum >/dev/null; then md5sum | cut -d' ' -f1; else md5 -q; fi; }

echo "Account $account   bucket $bucket   key $key   lock table $table"
# Hash the downloaded file itself: the checksum covers the exact bytes, including the trailing newline.
tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT
aws s3 cp "s3://$bucket/$key" "$tmp" --region "$region" >/dev/null || { echo "No state object at s3://$bucket/$key" >&2; exit 1; }
actual="$(md5 < "$tmp")"
summary="$(python3 -c "import json,sys; s=json.load(sys.stdin); print('serial', s.get('serial'), ' terraform', s.get('terraform_version'), ' resources', len(s.get('resources', [])))" < "$tmp")"
echo "Latest state:  $summary"
aws s3api list-object-versions --bucket "$bucket" --prefix "$key" --region "$region" --max-items 5 \
  --query 'Versions[].[LastModified,IsLatest,Size]' --output text | sed 's/^/   version  /'

stored="$(aws dynamodb get-item --table-name "$table" --region "$region" --key "{\"LockID\":{\"S\":\"$bucket/$key-md5\"}}" --query 'Item.Digest.S' --output text 2>/dev/null || true)"
locked="$(aws dynamodb get-item --table-name "$table" --region "$region" --key "{\"LockID\":{\"S\":\"$bucket/$key\"}}" --query 'Item.LockID.S' --output text 2>/dev/null || true)"
[ "$stored" = "None" ] && stored=""; [ "$locked" = "None" ] && locked=""
echo "Checksum of the S3 state:        $actual"
echo "Checksum stored in DynamoDB:     ${stored:-(none)}"
[ -z "$locked" ] || echo "STATE IS LOCKED right now (a run or a person is using it): $locked"

if [ "$actual" = "$stored" ]; then echo "OK: the checksums agree. Nothing to repair."; exit 0; fi
echo "MISMATCH: Terraform will stop with 'state data in S3 does not have the expected content'."
if ! $apply; then echo "Check the latest state above is the one you expect, then re-run with --apply to store $actual."; exit 1; fi
[ -z "$locked" ] || { echo "Refusing to repair while the state is locked." >&2; exit 1; }
read -r -p "Type '$env_name' to store the checksum $actual for $key: " answer
[ "$answer" = "$env_name" ] || { echo "Not confirmed. Nothing was changed."; exit 1; }
aws dynamodb put-item --table-name "$table" --region "$region" --item "{\"LockID\":{\"S\":\"$bucket/$key-md5\"},\"Digest\":{\"S\":\"$actual\"}}"
echo "Stored. Re-run the deploy."
