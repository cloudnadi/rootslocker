#!/usr/bin/env bash
# Builds the static frontend for an environment using Terraform outputs, uploads it to the
# private web bucket and invalidates CloudFront. Usage: scripts/deploy-frontend.sh <dev|staging|production>
set -euo pipefail
ENV="${1:?environment required}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_JSON="$(cd "$ROOT/infrastructure/envs/$ENV" && terraform output -json stack)"
get() { echo "$OUT_JSON" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s)['$1']))"; }

export NEXT_PUBLIC_STAGE="$ENV"
export NEXT_PUBLIC_AUTH_MODE="cognito"
export NEXT_PUBLIC_API_URL="$(get api_url)"
export NEXT_PUBLIC_SITE_URL="$(get web_url)"
export NEXT_PUBLIC_AWS_REGION="$(get region)"
export NEXT_PUBLIC_CUSTOMER_POOL_ID="$(get customer_pool_id)"
export NEXT_PUBLIC_CUSTOMER_CLIENT_ID="$(get customer_client_id)"
export NEXT_PUBLIC_ADMIN_POOL_ID="$(get admin_pool_id)"
export NEXT_PUBLIC_ADMIN_CLIENT_ID="$(get admin_client_id)"
# Cloudflare Turnstile site key (public). Optional: with none, the forms show no bot check (see docs/bugfixes/BUG-002.md).
export NEXT_PUBLIC_TURNSTILE_SITE_KEY="${TURNSTILE_SITE_KEY:-}"

npm run build --workspace frontend
# The local-dev persona picker is inert outside local builds; do not publish it at all.
rm -rf "$ROOT/frontend/out/dev-login"

BUCKET="$(get web_bucket)"
# Hashed assets are immutable; HTML must always revalidate.
aws s3 sync "$ROOT/frontend/out/_next" "s3://$BUCKET/_next" --delete --cache-control "public,max-age=31536000,immutable"
aws s3 sync "$ROOT/frontend/out" "s3://$BUCKET" --delete --exclude "_next/*" --cache-control "public,max-age=0,must-revalidate"
aws cloudfront create-invalidation --distribution-id "$(get web_distribution_id)" --paths "/*" >/dev/null
echo "Frontend deployed to $(get web_url)"
