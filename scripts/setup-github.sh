#!/usr/bin/env bash
# Sets up the GitHub side of the pipeline with the GitHub CLI: the GitHub environments, the variables the workflows read, and
# (optionally) environment protection and repository security features. Dry run by default: it changes nothing without --apply.
#
#   scripts/setup-github.sh                                  # dry run: shows what would be created or changed
#   scripts/setup-github.sh --apply                          # create environments and set the variables
#   scripts/setup-github.sh --apply --deploy-enabled true    # ... and turn the Deploy workflow on (DEPLOY_ENABLED)
#   scripts/setup-github.sh --apply --production-reviewer <github-login>   # required reviewer on `production` (repeatable)
#   scripts/setup-github.sh --apply --restrict-branches      # dev/staging deploy from main or develop, production only from main
#   scripts/setup-github.sh --apply --security-settings      # Dependabot alerts and fixes, secret scanning and push protection
#
# There are NO GitHub secrets to set: the workflows use OIDC (no AWS keys) and read only variables. What it sets:
#   repository variable   DEPLOY_ENABLED        (only with --deploy-enabled; otherwise left as it is)
#   per environment       AWS_DEPLOY_ROLE_ARN   derived from the account id in that environment's backend.hcl bucket name
#                         TF_BACKEND_HCL        contents of infrastructure/envs/<env>/backend.hcl (checked by check-backend-hcl.sh first)
#                         TF_VARS               contents of infrastructure/envs/<env>/terraform.tfvars
#   environments          dev, staging, production, and dev-plan, staging-plan (the plan workflow's environments; the plan workflow now uses staging-plan only)
# The *-plan environments get the same values as their deploy environment (they reuse its role).
#
# Override a role ARN with AWS_DEPLOY_ROLE_ARN_DEV / _STAGING / _PRODUCTION. Never prints variable values unless --show-values.
# It does not set branch protection: requiring status checks before CI has produced a single run would block every merge.
#
# Needs: the GitHub CLI (gh 2.31 or newer), logged in (gh auth login) with admin rights on the repository. Works with macOS bash 3.2.
set -euo pipefail

REPO=""; apply=false; show=false; deploy_enabled="keep"; restrict=false; security=false; no_check=false; prod_plan=false
reviewers=()
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) REPO="${2:-}"; shift ;;
    --apply) apply=true ;;
    --show-values) show=true ;;
    --deploy-enabled) deploy_enabled="${2:-}"; shift ;;
    --production-reviewer) reviewers+=("${2:-}"); shift ;;
    --restrict-branches) restrict=true ;;
    --security-settings) security=true ;;
    --production-plan) prod_plan=true ;;
    --no-backend-check) no_check=true ;;
    -h|--help) sed -n 2,25p "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

die() { echo "ERROR: $*" >&2; exit 1; }
step() { printf '\n==> %s\n' "$*"; }
case "$deploy_enabled" in keep|true|false) ;; *) die "--deploy-enabled takes true or false" ;; esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
command -v gh >/dev/null || die "the GitHub CLI (gh) is not installed: https://cli.github.com"
sha() { if command -v sha256sum >/dev/null; then sha256sum | cut -c1-8; else shasum -a 256 | cut -c1-8; fi; }
upper() { printf '%s' "$1" | tr '[:lower:]' '[:upper:]'; }

step "Preflight"
gh auth status >/dev/null 2>&1 || die "not logged in: run 'gh auth login'"
[ -n "$REPO" ] || REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner 2>/dev/null)" || die "could not work out the repository; pass --repo owner/name"
admin="$(gh api "repos/$REPO" --jq '.permissions.admin' 2>/dev/null)" || die "cannot read $REPO with this login"
[ "$admin" = "true" ] || echo "WARNING: this login is not an admin of $REPO; creating environments and protection will be refused."
echo "Repository: $REPO   mode: $($apply && echo APPLY || echo 'dry run (nothing will be changed)')"

# ---- what to set -----------------------------------------------------------------------------------------------------------
bad=0
envs_all="dev staging production dev-plan staging-plan"
$prod_plan && envs_all="$envs_all production-plan"

base_of() { printf '%s' "${1%-plan}"; }

# Current value of a variable (empty if unset). Repo-level when $2 is empty.
current() { if [ -n "$2" ]; then gh variable get "$1" --env "$2" --repo "$REPO" 2>/dev/null || true; else gh variable get "$1" --repo "$REPO" 2>/dev/null || true; fi; }
set_var() { # name value env
  if [ -n "$3" ]; then gh variable set "$1" --env "$3" --repo "$REPO" --body "$2" >/dev/null; else gh variable set "$1" --repo "$REPO" --body "$2" >/dev/null; fi
}
report() { # name envlabel value current note
  local n="$1" v="$3" cur="$4" note="$5" status lines
  if [ -z "$cur" ]; then status="create"; elif [ "$cur" = "$v" ]; then status="unchanged"; else status="update"; fi
  lines="$(printf '%s\n' "$v" | wc -l | tr -d ' ')"
  printf '    %-21s %-9s %s lines, sha256 %s%s\n' "$n" "$status" "$lines" "$(printf '%s' "$v" | sha)" "${note:+  ($note)}"
  $show && printf '%s\n' "$v" | sed 's/^/        | /'
  CHANGE="$status"
}

step "Environments and variables"
for env in $envs_all; do
  base="$(base_of "$env")"
  dir="$ROOT/infrastructure/envs/$base"
  [ -d "$dir" ] || { echo "  $env: no infrastructure/envs/$base; skipped"; continue; }
  backend_file="$dir/backend.hcl"; vars_file="$dir/terraform.tfvars"
  [ -f "$backend_file" ] && [ -f "$vars_file" ] || { echo "  $env: missing backend.hcl or terraform.tfvars in $dir; skipped"; bad=1; continue; }

  exists=false; gh api "repos/$REPO/environments/$env" >/dev/null 2>&1 && exists=true
  echo "  $env: environment $($exists && echo exists || echo 'will be created')"

  # AWS_DEPLOY_ROLE_ARN: the override, else the role the bootstrap creates in the account named in backend.hcl's bucket.
  override_var="AWS_DEPLOY_ROLE_ARN_$(upper "$(printf '%s' "$base" | tr -c 'A-Za-z0-9\n' '_')")"
  role="${!override_var:-}"; note="from $override_var"
  if [ -z "$role" ]; then
    bucket="$(sed -n -E 's/^[[:space:]]*bucket[[:space:]]*=[[:space:]]*"([^"]+)".*/\1/p' "$backend_file" | head -1)"
    acct="${bucket##*-}"
    case "$acct" in
      [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]) role="arn:aws:iam::$acct:role/rootslocker-github-deploy-$base"; note="account $acct from the backend bucket name" ;;
      *) echo "    AWS_DEPLOY_ROLE_ARN: cannot work out the account from bucket '$bucket'; set $override_var"; bad=1; role="" ;;
    esac
  fi

  # TF_BACKEND_HCL must pass the same check the workflows run first.
  backend="$(cat "$backend_file")"
  skip_backend=false
  if ! $no_check; then
    if ! out="$("$ROOT/scripts/check-backend-hcl.sh" "$base" "$backend_file" 2>&1)"; then
      echo "    TF_BACKEND_HCL: NOT SET. ${backend_file#"$ROOT"/} fails scripts/check-backend-hcl.sh:"
      printf '%s\n' "$out" | { grep '^::error::' || true; } | sed -e "s/^::error::Backend settings for '[^']*': /      - /" -e "s/[.] Use dynamodb_table[.]//"
      echo "      (fix the file, or the check and the workflows' Terraform version together; --no-backend-check sets it anyway)"
      bad=1; skip_backend=true
    fi
  fi
  vars="$(cat "$vars_file")"
  printf '%s' "$vars" | grep -q "web_domain" || { echo "    TF_VARS: $vars_file has no web_domain; skipped"; bad=1; vars=""; }

  report_and_set() { # name value
    local n="$1" v="$2" cur
    [ -n "$v" ] || return 0
    cur="$(current "$n" "$env")"
    report "$n" "" "$v" "$cur" "$3"
    if $apply && [ "$CHANGE" != "unchanged" ]; then
      $exists || { gh api -X PUT "repos/$REPO/environments/$env" --silent; exists=true; }
      set_var "$n" "$v" "$env"
    fi
  }
  report_and_set AWS_DEPLOY_ROLE_ARN "$role" "$note"
  $skip_backend || report_and_set TF_BACKEND_HCL "$backend" "from ${backend_file#"$ROOT"/}"
  report_and_set TF_VARS "$vars" "from ${vars_file#"$ROOT"/}"
  if $apply && ! $exists; then gh api -X PUT "repos/$REPO/environments/$env" --silent; fi
done

step "Repository variable DEPLOY_ENABLED"
cur_de="$(current DEPLOY_ENABLED "")"
echo "  current: ${cur_de:-(unset: the Deploy workflow skips everything)}"
if [ "$deploy_enabled" = "keep" ]; then
  echo "  left as it is (pass --deploy-enabled true to turn deployments on)"
else
  echo "  will be set to $deploy_enabled"
  $apply && set_var DEPLOY_ENABLED "$deploy_enabled" ""
fi

# ---- environment protection --------------------------------------------------------------------------------------------------
protect() { # env reviewers-csv branches-csv(or empty)
  local env="$1" reviewer_logins="$2" branches="$3" ids wait existing obj policy psr body login uid
  gh api "repos/$REPO/environments/$env" >/dev/null 2>&1 || { echo "  $env: does not exist yet (run with --apply first)"; return 0; }
  # Keep what is already configured: PUT replaces the protection rules, so read them and send them back with our additions.
  existing="$(gh api "repos/$REPO/environments/$env" --jq '[.protection_rules[]? | select(.type=="required_reviewers") | .reviewers[]? | {type: .type, id: .reviewer.id}]')"
  wait="$(gh api "repos/$REPO/environments/$env" --jq '[.protection_rules[]? | select(.type=="wait_timer") | .wait_timer][0] // 0')"
  policy="$(gh api "repos/$REPO/environments/$env" --jq '.deployment_branch_policy | tojson')"
  psr="$(gh api "repos/$REPO/environments/$env" --jq '[.protection_rules[]? | select(.type=="required_reviewers") | .prevent_self_review][0] // false')"
  ids="$( (printf '%s' "$existing" | grep -o '"id":[0-9]*' | cut -d: -f2 | tr '\n' ' ') || true )" # no reviewers yet: grep finds nothing
  obj="$(printf '%s' "$existing" | sed -e 's/^\[//' -e 's/\]$//')"
  if [ -n "$reviewer_logins" ]; then
    for login in $(printf '%s' "$reviewer_logins" | tr ',' ' '); do
      uid="$(gh api "users/$login" --jq .id 2>/dev/null)" || { echo "  $env: no GitHub user '$login'"; bad=1; continue; }
      case " $ids " in *" $uid "*) ;; *) obj="${obj:+$obj,}{\"type\":\"User\",\"id\":$uid}"; ids="$ids$uid " ;; esac
    done
  fi
  [ -z "$branches" ] || policy='{"protected_branches":false,"custom_branch_policies":true}'
  body="{\"wait_timer\":$wait,\"prevent_self_review\":$([ -n "$reviewer_logins" ] && echo true || echo "${psr:-false}"),\"reviewers\":[${obj}],\"deployment_branch_policy\":$policy}"
  echo "  $env: reviewers [${ids:-none}]${branches:+, deployments limited to: $branches}"
  if $apply; then
    printf '%s' "$body" | gh api -X PUT "repos/$REPO/environments/$env" --input - --silent
    for b in $(printf '%s' "$branches" | tr ',' ' '); do
      gh api -X POST "repos/$REPO/environments/$env/deployment-branch-policies" -f "name=$b" -f type=branch --silent 2>/dev/null || true
    done
  fi
}

if [ ${#reviewers[@]} -gt 0 ] || $restrict; then
  step "Environment protection"
  prod_reviewers=""; [ ${#reviewers[@]} -gt 0 ] && prod_reviewers="$(printf '%s,' "${reviewers[@]}" | sed 's/,$//')"
  $restrict && b_prod="main" || b_prod=""
  $restrict && b_dev="main,develop" || b_dev=""
  [ -z "$prod_reviewers$b_prod" ] || protect production "$prod_reviewers" "$b_prod"
  [ -z "$b_dev" ] || { protect dev "" "$b_dev"; protect staging "" "$b_dev"; }
  $restrict && echo "  Note: with this, production deploys only run from 'main'. Run the Deploy workflow on main (or push to main) to reach production."
fi

# ---- repository security features --------------------------------------------------------------------------------------------
if $security; then
  step "Repository security features"
  try() { # label command...
    local label="$1"; shift
    if $apply; then
      if out="$("$@" 2>&1)"; then echo "  $label: enabled"; else echo "  $label: FAILED: $(printf '%s' "$out" | head -1)"; bad=1; fi
    else
      echo "  $label: would enable"
    fi
  }
  try "Dependabot alerts" gh api -X PUT "repos/$REPO/vulnerability-alerts" --silent
  try "Dependabot security updates" gh api -X PUT "repos/$REPO/automated-security-fixes" --silent
  try "Secret scanning and push protection" sh -c "printf '%s' '{\"security_and_analysis\":{\"secret_scanning\":{\"status\":\"enabled\"},\"secret_scanning_push_protection\":{\"status\":\"enabled\"}}}' | gh api -X PATCH repos/$REPO --input - --silent"
  echo "  (secret scanning on a private repository needs GitHub Advanced Security; a refusal above means the plan does not include it)"
fi

step "Summary"
$apply || echo "Dry run only. Re-run with --apply to make these changes."
echo "Not done by this script: branch protection or rulesets (require status checks only after CI has run on a pull request), and"
echo "the first environment's required reviewers unless you passed --production-reviewer. See docs/soc2-readiness.md."
[ "$bad" -eq 0 ] || { echo "Some items were skipped or failed (see above)."; exit 1; }
