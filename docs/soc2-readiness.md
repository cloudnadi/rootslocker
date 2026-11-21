# SOC 2 readiness

This is a readiness record, not an attestation. A SOC 2 report is issued by an independent CPA firm after an audit; a Type II report covers controls observed over a period (usually 3 to 12 months). This page tracks which technical controls exist, how to turn on the ones that are opt-in, and what has to be done outside the repository.

Last assessed: 2026-11-20, against staging, from the repository and Terraform plus passive requests to the staging URLs. Nothing here was checked inside the AWS account.

## Controls in place

| Area | Control | Where |
| --- | --- | --- |
| Access | Admin MFA required, 12+ character passwords, no user-existence leaks, short token lifetimes, role-based admin permissions | `infrastructure/modules/cognito`, `shared/` RBAC |
| Perimeter | WAF managed rule sets, per-route rate limits, secret origin-verify header, optional admin IP allow-list | `infrastructure/modules/waf`, `modules/cdn` |
| Encryption | HTTPS only with HSTS preload, KMS key with rotation, S3 and DynamoDB encryption, TLS-only bucket policies | `modules/kms`, `modules/storage`, `modules/cdn` |
| Monitoring | CloudWatch alarms to a mailbox, structured logs with redaction, in-app audit log, X-Ray tracing | `modules/monitoring`, `backend/src/services/audit.ts` |
| Resilience | DynamoDB point-in-time recovery, S3 versioning, documented rollback | `modules/dynamodb`, [deployment.md](deployment.md#rollback) |
| Change | Pull requests, CI (lint, types, tests, `npm audit`, gitleaks, Trivy), production deployed only by a manual, confirmed workflow run on `main`, OIDC (no stored AWS keys) | `.github/workflows` |

## Added for SOC 2 (P0)

- **WAF request log** (on by default): every environment's web ACL now logs to a CloudWatch log group `aws-waf-logs-<env prefix>` in us-east-1, with the `Authorization` header and cookies redacted. Retention is `security_log_retention_days` (default 365) on the stack.
- **Account security baseline** (opt-in): `infrastructure/bootstrap/security.tf` creates, once per AWS account, a multi-region CloudTrail with log-file validation encrypted with a customer-managed key, GuardDuty, AWS Config with ten managed rules, versioned and TLS-only log buckets with the retention period, and e-mail alerts for GuardDuty findings (medium and above) and non-compliant Config rules.
- **API access log retention** now follows `security_log_retention_days` (365 days) instead of the per-environment 30 or 90 days. CloudFront access logs in S3 already expire after 365 days. Lambda application logs keep the per-environment `log_retention_days`.
- **CI can be started by hand** (`workflow_dispatch` on `ci.yml`), so there is evidence of the checks even if pull-request runs are not starting.

### Turning on the security baseline

The steps below are summarised; [bootstrap-apply.md](bootstrap-apply.md) is the full runbook, and each of the three services (`enable_cloudtrail`, `enable_guardduty`, `enable_config`) can be switched off if the account already has it.

It is off by default: these services bill per use, and an AWS Organization may already provide them. Check first:

```bash
aws cloudtrail describe-trails
aws guardduty list-detectors
aws configservice describe-configuration-recorders
```

If the account has none of them, add the two variables to your usual bootstrap apply (see [deployment.md](deployment.md#2-bootstrap-once-per-aws-account)):

```bash
cd infrastructure/bootstrap
terraform apply -var enable_security_baseline=true -var 'security_alert_emails=["security@example.com"]'   # plus your usual -var arguments
```

Then confirm the subscription e-mail AWS sends to each alert address. GuardDuty and Config are regional (the bootstrap region); CloudTrail covers all regions. Turning the baseline off later is blocked on purpose by `prevent_destroy` on the audit-log buckets.

Not verified: this was checked with `terraform validate` only. It has not been planned or applied, the Config rule identifiers are checked by AWS at apply time, and Trivy (which CI runs on `infrastructure/`) was not available to run locally. Apply it to the non-production account first.

## GitHub settings (cannot be set from the repository)

These are the controls an auditor will ask to see evidence of. Set them in the repository settings, then keep a screenshot or export as evidence.

**This repository is on a personal GitHub account without branch rulesets, required reviewers on environments or code scanning (GitHub Advanced Security).** Those items below are marked *not available* and are an accepted gap, not a to-do. Compensating controls: every change goes through a pull request with CI (lint, types, tests, `npm audit`, gitleaks, Trivy, E2E); the repository has a single owner; production is deployed only by a manual "Run workflow" on `main` that needs a typed confirmation, so a merge never reaches production by itself; deploys use OIDC with no stored AWS keys; and Dependabot is on. The CodeQL workflow was removed because it can never pass on this plan. An auditor would likely want the gap closed (a plan that has these controls) before a Type II period starts.

**Actions**
- [ ] Settings, Actions, General: Actions are allowed for this repository, and the CI workflow is enabled (Actions tab, CI, check it does not say "disabled"). No check run has appeared on recent pull requests; if they still do not start, run CI by hand with "Run workflow" and look at whether runs need approval.

`scripts/setup-github.sh` can apply the environment and code-security items below with the GitHub CLI (`--production-reviewer <login> --restrict-branches --security-settings`, dry run by default; the reviewer and secret-scanning parts are refused on a plan without them, which is expected here). It does not set branch protection: requiring status checks before CI has produced a single run would block every merge.

**Branch protection (a ruleset for `main` and `develop`) — *not available on this plan***
- [ ] Require a pull request before merging, with at least 1 approving review; dismiss stale approvals when new commits are pushed.
- [ ] Require status checks to pass, with the branch up to date: `Lint · Type check · Unit tests`, `Security scan`, `Build`, `Integration tests (DynamoDB Local)`, `E2E (Playwright)`.
- [ ] Require conversation resolution; block force pushes and branch deletion; apply the rules to administrators too.

**Environments (Settings, Environments)**
- [ ] `production`: required reviewers, with "Prevent self-review" on. *Not available on this plan; replaced by the manual production trigger.*
- [ ] `dev`, `staging`, `production`: deployment branches limited to `main` (and `develop` if dev deploys from it), so nothing can be deployed from a feature branch.

**Code security** (code scanning / CodeQL is not available on this plan)
- [ ] Enable Dependabot alerts and Dependabot security updates (currently disabled).
- [ ] Enable secret scanning and push protection.

## Second batch (P1)

Done:
- Security-log retention of about a year for the WAF log and the API access log (above).
- [Backup and disaster recovery](disaster-recovery.md): what is protected, proposed recovery targets, restore runbooks and a restore-test record. The targets need an owner's sign-off and the restores have not been rehearsed.
- [Privacy requests](privacy-requests.md): where personal data lives and a proposal for export and deletion. Account deletion and data export are still **not implemented**; the page lists the decisions needed first.

Done with the inputs you supplied:
- **Admin IP allow-list (staging):** `admin_allowed_cidrs = ["218.112.123.0/24"]` in `infrastructure/envs/staging/terraform.tfvars`. `/admin/*` (the admin API and portal) returns 403 from the WAF for any other IPv4 address, and IPv6 clients are blocked too. **CI deploys use the `TF_VARS` GitHub variable, not this file**, so add the same line to the `staging` environment's `TF_VARS` for it to take effect on the next deploy. If you are locked out, remove the line from `TF_VARS` and deploy again. Production is unchanged (no allow-list); add it there once staging has proven it.
- **`/.well-known/security.txt`:** published from `frontend/public/.well-known/security.txt` with `rootslocker@gmail.com` as the contact. It expires on 2027-11-15 (RFC 9116 wants an expiry within a year): renew it before then.
- **Terraform provider lock files:** committed for all five roots (dev, staging, production, bootstrap, dns), with hashes for Linux and macOS on both Intel/AMD and ARM. See [terraform-state.md](terraform-state.md#provider-lock-files).
- **Restore test:** `scripts/restore-test.sh <env> --run` rehearses the DynamoDB restore and prints the record to keep ([disaster-recovery.md](disaster-recovery.md#restore-test-to-schedule)). It needs someone with credentials for the account; run it on staging first.

Decided:
- **Customer MFA** stays optional for now. Revisit when the customer base or risk assessment changes.

Still waiting:
- [ ] **Run the first restore test** and file the record.
- [x] **Content-Security-Policy, scripts:** every exported page now carries a script-hash policy in a `<meta>` tag (`frontend/scripts/add-csp-hashes.mjs`, run by `npm run build`), so a browser blocks any inline script that is not one of that page's own. The CloudFront header still lists `'unsafe-inline'` for scripts, because one header cannot carry the hash of every page's data script; the browser enforces the stricter of the two. Checked in Chromium on all 96 pages (no violations) and with an injected script (blocked). A scanner that only reads the header will still flag `'unsafe-inline'`.
- [ ] **Content-Security-Policy, styles:** `style-src` keeps `'unsafe-inline'` (React inline `style` attributes). Lower risk than scripts; removing it means moving every inline style to classes.

## Still to do outside the code

- The policy set an auditor expects: information security, access control and periodic access reviews, change management, incident response, vendor management (Razorpay, Cloudflare Turnstile, Anthropic, AWS SES), data retention and disposal, risk assessment, onboarding and offboarding, security training. Business continuity is started in [disaster-recovery.md](disaster-recovery.md).
- Apply the scoped deploy role and decide on the security baseline: [bootstrap-apply.md](bootstrap-apply.md) has the pre-check (`scripts/bootstrap-precheck.sh`), the expected plan, verification and rollback. The deploy role is still `PowerUserAccess` until the bootstrap is applied.
- Choose an auditor and an evidence-collection tool; run a Type I first, then start the Type II observation window.
