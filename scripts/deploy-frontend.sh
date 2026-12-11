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
# Cloudflare Turnstile site key (public, safe to commit). TURNSTILE_SITE_KEY overrides it; the per-environment default
# keeps hand-run deploys and CI in step, because the API enforces the bot check as soon as its secret is set and a
# build without the key would leave every public form failing (docs/bugfixes/BUG-009.md, docs/turnstile.md).
case "$ENV" in
  staging) DEFAULT_TURNSTILE_SITE_KEY="0x4AAAAAAGE3NMQPxbIe1_ln" ;;
  production) DEFAULT_TURNSTILE_SITE_KEY="0x4AAAAAAGE3RslvyXpnBY-b" ;;
  *) DEFAULT_TURNSTILE_SITE_KEY="" ;;
esac
export NEXT_PUBLIC_TURNSTILE_SITE_KEY="${TURNSTILE_SITE_KEY:-$DEFAULT_TURNSTILE_SITE_KEY}"
if [ -n "$NEXT_PUBLIC_TURNSTILE_SITE_KEY" ]; then echo "Turnstile site key: $NEXT_PUBLIC_TURNSTILE_SITE_KEY"; else echo "WARNING: no Turnstile site key; public forms show no bot check" >&2; fi

# Google Tag Manager container (public). GTM_ID overrides it. Production only by default, so staging visits do not count
# in the live analytics; to check tags on staging, deploy it with GTM_ID=GTM-T3N5Z7PN.
case "$ENV" in
  production) DEFAULT_GTM_ID="GTM-T3N5Z7PN" ;;
  *) DEFAULT_GTM_ID="" ;;
esac
export NEXT_PUBLIC_GTM_ID="${GTM_ID:-$DEFAULT_GTM_ID}"
if [ -n "$NEXT_PUBLIC_GTM_ID" ]; then echo "Google Tag Manager: $NEXT_PUBLIC_GTM_ID"; else echo "Google Tag Manager: off"; fi

# OpenAI (ChatGPT ads) measurement Pixel (public id). OPENAI_PIXEL_ID overrides it. Production only by default, so staging
# visits do not count as ad conversions; to check it on staging, deploy with OPENAI_PIXEL_ID=GHogzFSPF4WNAEqHaFRJTW.
# OPENAI_PIXEL_DEBUG=true|false sets the Pixel's console logging (default: on, as in the snippet from Ads Manager).
case "$ENV" in
  production) DEFAULT_OPENAI_PIXEL_ID="GHogzFSPF4WNAEqHaFRJTW" ;;
  *) DEFAULT_OPENAI_PIXEL_ID="" ;;
esac
export NEXT_PUBLIC_OPENAI_PIXEL_ID="${OPENAI_PIXEL_ID:-$DEFAULT_OPENAI_PIXEL_ID}"
export NEXT_PUBLIC_OPENAI_PIXEL_DEBUG="${OPENAI_PIXEL_DEBUG:-true}"
if [ -n "$NEXT_PUBLIC_OPENAI_PIXEL_ID" ]; then echo "OpenAI Pixel: $NEXT_PUBLIC_OPENAI_PIXEL_ID (debug $NEXT_PUBLIC_OPENAI_PIXEL_DEBUG)"; else echo "OpenAI Pixel: off"; fi

# Release shown at the bottom of the admin sidebar (docs/releases.md). APP_VERSION / COMMIT_SHA override it. `git describe`
# gives the release tag (v1.4.0) when HEAD is tagged, or v1.4.0-3-gabc1234 for a build 3 commits after it. The checkout needs
# its tags (actions/checkout with fetch-depth: 0); without any, the build is labelled "untagged".
export NEXT_PUBLIC_COMMIT_SHA="${COMMIT_SHA:-$(git -C "$ROOT" rev-parse --short=12 HEAD 2>/dev/null || echo unknown)}"
export NEXT_PUBLIC_APP_VERSION="${APP_VERSION:-$(git -C "$ROOT" describe --tags --match 'v[0-9]*' 2>/dev/null || echo untagged)}"
echo "Release: $NEXT_PUBLIC_APP_VERSION ($NEXT_PUBLIC_COMMIT_SHA) on $ENV"

npm run build --workspace frontend
# The local-dev persona picker is inert outside local builds; do not publish it at all.
rm -rf "$ROOT/frontend/out/dev-login"

BUCKET="$(get web_bucket)"
# Hashed assets are immutable; HTML must always revalidate.
aws s3 sync "$ROOT/frontend/out/_next" "s3://$BUCKET/_next" --delete --cache-control "public,max-age=31536000,immutable"
aws s3 sync "$ROOT/frontend/out" "s3://$BUCKET" --delete --exclude "_next/*" --cache-control "public,max-age=0,must-revalidate"
aws cloudfront create-invalidation --distribution-id "$(get web_distribution_id)" --paths "/*" >/dev/null
echo "Frontend deployed to $(get web_url)"
