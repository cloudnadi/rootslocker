#!/usr/bin/env bash
# Checks the Terraform backend settings (the TF_BACKEND_HCL variable / backend.hcl) before `terraform init`, so a wrong
# setting stops the job with a clear message instead of a confusing state error halfway through an apply.
#
#   ENV_NAME=dev TF_BACKEND_HCL="$(cat backend.hcl)" scripts/check-backend-hcl.sh
#   scripts/check-backend-hcl.sh dev backend.hcl
#
# Rules (see docs/terraform-state.md):
#  - bucket, region and dynamodb_table are set: the lock table is the one place state is locked and checksummed.
#  - use_lockfile is NOT set: it needs Terraform 1.10, the workflows pin 1.9.8, and mixing both lock styles leaves the
#    DynamoDB checksum out of date ("state data in S3 does not have the expected content").
#  - key is NOT set here: every environment's main.tf fixes its own key (rootslocker/<env>/terraform.tfstate), so two
#    environments can never share a state file by a copy-paste mistake.
set -euo pipefail

env_name="${1:-${ENV_NAME:-}}"
if [ $# -ge 2 ]; then content="$(cat "$2")"; else content="${TF_BACKEND_HCL:-}"; fi

errors=()
value() { printf '%s\n' "$content" | sed -n -E "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\"?([^\"#]*)\"?[[:space:]]*(#.*)?$/\1/p" | head -1 | sed -E 's/[[:space:]]+$//'; }
has() { printf '%s\n' "$content" | grep -Eq "^[[:space:]]*$1[[:space:]]*="; }

[ -n "$env_name" ] || errors+=("no environment name given (ENV_NAME or first argument)")
[ -n "$content" ] || errors+=("the backend settings are empty (TF_BACKEND_HCL)")

if [ -n "$content" ]; then
  for k in bucket region dynamodb_table; do has "$k" || errors+=("'$k' is missing"); done
  has use_lockfile && errors+=("'use_lockfile' must not be set: the workflows use Terraform 1.9.8, which rejects it. Use dynamodb_table.")
  has key && errors+=("'key' must not be set here: each environment fixes its own state key in main.tf.")
  bucket="$(value bucket)"; table="$(value dynamodb_table)"
  [ -z "$bucket" ] || case "$bucket" in rootslocker-terraform-state-*) ;; *) errors+=("bucket '$bucket' does not look like the state bucket (rootslocker-terraform-state-<account id>)") ;; esac
  [ -z "$table" ] || [ "$table" = "rootslocker-terraform-locks" ] || errors+=("dynamodb_table '$table' should be rootslocker-terraform-locks")
  case "$bucket" in *"<"*|*">"*) errors+=("bucket still contains a placeholder: $bucket") ;; esac
fi

if [ ${#errors[@]} -gt 0 ]; then
  for e in "${errors[@]}"; do echo "::error::Backend settings for '${env_name:-?}': $e" >&2; done
  echo "See docs/terraform-state.md for the expected backend.hcl." >&2
  exit 1
fi
echo "Backend settings for '$env_name' look right (bucket $(value bucket), lock table $(value dynamodb_table))."
