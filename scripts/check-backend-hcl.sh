#!/usr/bin/env bash
# Checks the Terraform backend settings (the TF_BACKEND_HCL variable / backend.hcl) before `terraform init`, so a wrong
# setting stops the job with a clear message instead of a confusing state error halfway through an apply.
#
#   ENV_NAME=dev TF_BACKEND_HCL="$(cat backend.hcl)" scripts/check-backend-hcl.sh
#   scripts/check-backend-hcl.sh dev backend.hcl
#
# Rules (see docs/terraform-state.md):
#  - bucket, region and use_lockfile = "true" are set: state is locked with an S3 lock file next to the state object
#    (Terraform 1.11 or newer; the workflows pin it).
#  - dynamodb_table is NOT set: mixing both lock styles leaves the old DynamoDB checksum out of date
#    ("state data in S3 does not have the expected content").
#  - key is NOT set here: every environment's main.tf fixes its own key (rootslocker/<env>/terraform.tfstate), so two
#    environments can never share a state file by a copy-paste mistake.
set -euo pipefail

env_name="${1:-${ENV_NAME:-}}"
if [ $# -ge 2 ]; then content="$(cat "$2")"; else content="${TF_BACKEND_HCL:-}"; fi

errors=()
# No pipes from printf here: with pipefail, `printf | grep -q` (or `| head -1`) can fail with SIGPIPE when the reader exits
# early, so a setting that IS present would read as missing on a busy runner. Here-strings and shell trimming avoid that.
value() { local v; v="$(sed -n -E "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*\"?([^\"#]*)\"?[[:space:]]*(#.*)?$/\1/p" <<<"$content")"; v="${v%%$'\n'*}"; printf '%s' "${v%"${v##*[![:space:]]}"}"; }
has() { grep -Eq "^[[:space:]]*$1[[:space:]]*=" <<<"$content"; }

[ -n "$env_name" ] || errors+=("no environment name given (ENV_NAME or first argument)")
[ -n "$content" ] || errors+=("the backend settings are empty (TF_BACKEND_HCL)")

if [ -n "$content" ]; then
  for k in bucket region use_lockfile; do has "$k" || errors+=("'$k' is missing"); done
  has dynamodb_table && errors+=("'dynamodb_table' must not be set: state is locked with use_lockfile; setting both leaves the DynamoDB checksum out of date.")
  has key && errors+=("'key' must not be set here: each environment fixes its own state key in main.tf.")
  bucket="$(value bucket)"; lockfile="$(value use_lockfile)"
  [ -z "$bucket" ] || case "$bucket" in rootslocker-terraform-state-*) ;; *) errors+=("bucket '$bucket' does not look like the state bucket (rootslocker-terraform-state-<account id>)") ;; esac
  [ -z "$lockfile" ] || [ "$lockfile" = "true" ] || errors+=("use_lockfile must be \"true\" (it is '$lockfile')")
  case "$bucket" in *"<"*|*">"*) errors+=("bucket still contains a placeholder: $bucket") ;; esac
fi

if [ ${#errors[@]} -gt 0 ]; then
  for e in "${errors[@]}"; do echo "::error::Backend settings for '${env_name:-?}': $e" >&2; done
  echo "See docs/terraform-state.md for the expected backend.hcl." >&2
  exit 1
fi
echo "Backend settings for '$env_name' look right (bucket $(value bucket), locking with an S3 lock file)."
