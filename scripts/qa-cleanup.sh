#!/usr/bin/env bash
# Clears the data the QA audits (17–27 Nov 2026) left on staging: the QA accounts' requests, quotations, orders,
# payments, gift orders, tickets and notifications, and the signed-out contact / quote / hamper submissions sent from
# the QA mailboxes. A wrapper around `npm run test-data:clear` (backend/src/scripts/clear-test-data.ts).
#
#   scripts/qa-cleanup.sh                       # dry run: lists what would be deleted, changes nothing
#   scripts/qa-cleanup.sh --apply               # deletes it (shows the counts, asks you to type DELETE)
#   scripts/qa-cleanup.sh --guest-email me+*@rootslocker.com   # add a mailbox used for the manual tests
#
# Needs AWS credentials for the staging account (e.g. AWS_PROFILE). Never runs against production.
# Only the accounts and mailboxes below are touched: real customers' records are never selected.
# Not removed: the accounts themselves (sign-in, profile, locker ID), uploaded files in S3, the paused offer
# QATEST26 (delete it in Admin → Offers & codes if no longer wanted), and the audit log.
set -euo pipefail
cd "$(dirname "$0")/.."

STAGE="${STAGE:-staging}"
if [[ "$STAGE" == "production" || "${TABLE_NAME:-}" == *production* ]]; then
  echo "Refusing: this script never runs against production." >&2
  exit 1
fi
export STAGE
export TABLE_NAME="${TABLE_NAME:-rootslocker-${STAGE}-main}"
export AWS_REGION="${AWS_REGION:-ap-south-1}"

# Accounts created or used by the audits. Ones never verified have no account and are skipped.
ACCOUNTS=(
  qa_shopper1@rootslocker.com
  qa_shopper2@rootslocker.com
  qa_shopper3@rootslocker.com
  qa_shopper4@rootslocker.com
  qa_shopper1+bf@rootslocker.com
  qa_shopper3+guest1795697413@rootslocker.com
  qa.auto+reg1795669766@rootslocker.com
  qa.auto+reg1795679600@rootslocker.com
)

# Mailboxes the signed-out form tests were sent from; `+*` = the mailbox and every plus-tag of it.
GUEST_EMAILS=(
  'qa.auto+*@rootslocker.com'
  'qa_shopper1+*@rootslocker.com'
  'qa_shopper2+*@rootslocker.com'
  'qa_shopper3+*@rootslocker.com'
  'qa_shopper4+*@rootslocker.com'
  'qa+*@rootslocker.com'
)

args=(--skip-missing)
for a in "${ACCOUNTS[@]}"; do args+=(--user "$a"); done
for g in "${GUEST_EMAILS[@]}"; do args+=(--guest-email "$g"); done

echo "Stage $STAGE, table $TABLE_NAME, region $AWS_REGION" >&2
exec npm run --silent test-data:clear -- "${args[@]}" "$@"
