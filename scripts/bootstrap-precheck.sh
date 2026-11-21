#!/usr/bin/env bash
# Read-only look at one AWS account before you apply infrastructure/bootstrap: which account this is, whether the scoped deploy role is
# already in place, and whether the account already has an audit trail, GuardDuty and AWS Config (so you know whether to turn on the
# security baseline). It only runs describe/list/get calls and changes nothing.
#
#   scripts/bootstrap-precheck.sh                 # uses your current AWS credentials and AWS_REGION (default ap-south-1)
#
# Run it once in each account (the non-production account first). See docs/bootstrap-apply.md.
set -euo pipefail

REGION="${AWS_REGION:-ap-south-1}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
command -v aws >/dev/null || { echo "ERROR: the AWS CLI is not installed" >&2; exit 1; }
a() { aws --region "$REGION" "$@"; }
step() { printf '\n==> %s\n' "$*"; }

step "Account"
ACCOUNT="$(a sts get-caller-identity --query Account --output text)" || { echo "ERROR: AWS credentials are not working" >&2; exit 1; }
echo "Account $ACCOUNT, region $REGION, identity $(a sts get-caller-identity --query Arn --output text)"
envs=""
for f in "$ROOT"/infrastructure/envs/*/backend.hcl; do
  [ -f "$f" ] || continue
  if grep -q "rootslocker-terraform-state-$ACCOUNT" "$f"; then envs="$envs $(basename "$(dirname "$f")")"; fi
done
if [ -n "$envs" ]; then echo "This account holds the Terraform state of:$envs"; else echo "WARNING: no environment in infrastructure/envs/*/backend.hcl points at this account's state bucket. Is this the right account?"; fi

step "Deploy roles (PR #64: PowerUserAccess replaced by a service list)"
roles="$(a iam list-roles --query "Roles[?starts_with(RoleName, 'rootslocker-github-deploy-')].RoleName" --output text 2>/dev/null || true)"
if [ -z "$roles" ]; then
  echo "No rootslocker-github-deploy-* roles found: the bootstrap has not been applied in this account, or this login cannot list roles."
else
  for r in $roles; do
    attached="$(a iam list-attached-role-policies --role-name "$r" --query 'AttachedPolicies[].PolicyName' --output text 2>/dev/null || true)"
    inline="$(a iam list-role-policies --role-name "$r" --query 'PolicyNames' --output text 2>/dev/null || true)"
    if printf '%s' "$inline" | grep -qw "manage-rootslocker-services" && ! printf '%s' "$attached" | grep -qw "PowerUserAccess"; then
      state="APPLIED (scoped service list, no PowerUserAccess)"
    elif printf '%s' "$attached" | grep -qw "PowerUserAccess"; then
      state="NOT APPLIED (still has PowerUserAccess)"
    else
      state="UNEXPECTED (check by hand)"
    fi
    echo "  $r: $state"
    echo "      managed: ${attached:-none}   inline: ${inline:-none}"
    # Which GitHub environments may assume this role? The bootstrap trusts <env> and <env>-plan, in the plain and the id-based subject form.
    env_of="${r#rootslocker-github-deploy-}"
    subs="$(a iam get-role --role-name "$r" --query 'Role.AssumeRolePolicyDocument.Statement[].Condition.StringEquals."token.actions.githubusercontent.com:sub"' --output text 2>/dev/null || true)"
    missing=""
    for want in "environment:$env_of" "environment:$env_of-plan"; do
      printf '%s' "$subs" | tr '\t' '\n' | grep -q ":$want\$" || missing="$missing $want"
    done
    if [ -z "$subs" ]; then echo "      trust: could not read the trust policy"
    elif [ -z "$missing" ]; then echo "      trust: allows environment:$env_of and environment:$env_of-plan"
    else echo "      trust: MISSING$missing (a GitHub job in that environment cannot assume this role; re-apply the bootstrap, or compare with the other deploy roles)"; fi
  done
fi

step "Security baseline (PR #68): what this account already has"
have_trail_ok=false
trails="$(a cloudtrail describe-trails --include-shadow-trails --query 'trailList[].[Name,IsMultiRegionTrail,IsOrganizationTrail,LogFileValidationEnabled]' --output text 2>/dev/null || true)"
if [ -n "$trails" ]; then
  echo "CloudTrail trails (name, multi-region, organisation trail, log validation):"; printf '%s\n' "$trails" | sed 's/^/  /'
  # A multi-region trail (or an organisation trail) already covers what the baseline's trail would add.
  printf '%s\n' "$trails" | awk '$2=="True"||$3=="True"{f=1} END{exit !f}' && have_trail_ok=true
else
  echo "CloudTrail: no trail visible."
fi
detectors="$(a guardduty list-detectors --query 'DetectorIds' --output text 2>/dev/null || true)"
if [ -n "$detectors" ]; then echo "GuardDuty: detector $detectors"; else echo "GuardDuty: none in $REGION"; fi
recorders="$(a configservice describe-configuration-recorders --query 'ConfigurationRecorders[].name' --output text 2>/dev/null || true)"
if [ -n "$recorders" ]; then echo "AWS Config: recorder $recorders"; else echo "AWS Config: no recorder in $REGION"; fi
if aws --region "$REGION" cloudtrail describe-trails --query 'trailList[?IsOrganizationTrail==`true`].Name' --output text 2>/dev/null | grep -q .; then
  echo "NOTE: an organisation trail exists; a second trail here would be a second, billed copy of management events."
fi

step "What this suggests"
vars=""
$have_trail_ok && vars="$vars -var enable_cloudtrail=false"
[ -z "$detectors" ] || vars="$vars -var enable_guardduty=false"
[ -z "$recorders" ] || vars="$vars -var enable_config=false"
if [ -z "$vars" ]; then
  echo "None of the three exists here: -var enable_security_baseline=true would add CloudTrail, GuardDuty and AWS Config."
elif [ "$vars" = " -var enable_cloudtrail=false -var enable_guardduty=false -var enable_config=false" ]; then
  echo "All three already exist here. Leave the baseline off (it would only duplicate and bill for them), and use what the account has."
else
  echo "Some of it already exists. To add only what is missing, use:"
  echo "  -var enable_security_baseline=true$vars"
fi
echo "Next: docs/bootstrap-apply.md (plan first, apply to the non-production account before production)."
