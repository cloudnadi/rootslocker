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
| Change | Pull requests, CI (lint, types, tests, `npm audit`, gitleaks, Trivy, CodeQL), approval gate for production, OIDC (no stored AWS keys) | `.github/workflows` |

## Added for SOC 2 (P0)

- **WAF request log** (on by default): every environment's web ACL now logs to a CloudWatch log group `aws-waf-logs-<env prefix>` in us-east-1, with the `Authorization` header and cookies redacted. Retention is `security_log_retention_days` (default 365) on the stack.
- **Account security baseline** (opt-in): `infrastructure/bootstrap/security.tf` creates, once per AWS account, a multi-region CloudTrail with log-file validation encrypted with a customer-managed key, GuardDuty, AWS Config with ten managed rules, versioned and TLS-only log buckets with the retention period, and e-mail alerts for GuardDuty findings (medium and above) and non-compliant Config rules.
- **API access log retention** now follows `security_log_retention_days` (365 days) instead of the per-environment 30 or 90 days. CloudFront access logs in S3 already expire after 365 days. Lambda application logs keep the per-environment `log_retention_days`.
- **CI can be started by hand** (`workflow_dispatch` on `ci.yml`), so there is evidence of the checks even if pull-request runs are not starting.

### Turning on the security baseline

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

**Actions**
- [ ] Settings, Actions, General: Actions are allowed for this repository, and the CI workflow is enabled (Actions tab, CI, check it does not say "disabled"). No check run has appeared on recent pull requests; if they still do not start, run CI by hand with "Run workflow" and look at whether runs need approval.

**Branch protection (a ruleset for `main` and `develop`)**
- [ ] Require a pull request before merging, with at least 1 approving review; dismiss stale approvals when new commits are pushed.
- [ ] Require status checks to pass, with the branch up to date: `Lint · Type check · Unit tests`, `Security scan`, `Build`, `Integration tests (DynamoDB Local)`, `E2E (Playwright)`.
- [ ] Require conversation resolution; block force pushes and branch deletion; apply the rules to administrators too.

**Environments (Settings, Environments)**
- [ ] `production`: required reviewers, with "Prevent self-review" on.
- [ ] `dev`, `staging`, `production`: deployment branches limited to `main` (and `develop` if dev deploys from it), so nothing can be deployed from a feature branch.

**Code security**
- [ ] Enable Dependabot alerts and Dependabot security updates (currently disabled).
- [ ] Enable secret scanning and push protection.

## Second batch (P1)

Done:
- Security-log retention of about a year for the WAF log and the API access log (above).
- [Backup and disaster recovery](disaster-recovery.md): what is protected, proposed recovery targets, restore runbooks and a restore-test record. The targets need an owner's sign-off and the restores have not been rehearsed.
- [Privacy requests](privacy-requests.md): where personal data lives and a proposal for export and deletion. Account deletion and data export are still **not implemented**; the page lists the decisions needed first.

Waiting on a decision or an input:
- [ ] **Admin IP allow-list** (`admin_allowed_cidrs`): needs the office or VPN address ranges. It is commented out in `infrastructure/envs/staging/terraform.tfvars`.
- [ ] **`/.well-known/security.txt`**: needs a monitored security mailbox to publish as the contact.
- [ ] **Terraform provider lock file**: `.terraform.lock.hcl` is gitignored, so provider versions float on every `terraform init`. Committing it needs hashes for every platform you use (CI is Linux; developers may use macOS or Windows), generated with `terraform providers lock -platform=...`; decide the platforms and remove the gitignore entry.
- [ ] **Content-Security-Policy `'unsafe-inline'`** for scripts and styles: removing it means hashing or nonce-ing the inline scripts that Next.js emits in the static export. A real piece of work with a visual and functional check; best done on its own.
- [ ] **Customer MFA** is optional; decide whether to prompt customers to enrol or require it.
- [ ] **Restore test**: run the first one on staging and keep the record ([disaster-recovery.md](disaster-recovery.md#restore-test-to-schedule)).

## Still to do outside the code

- The policy set an auditor expects: information security, access control and periodic access reviews, change management, incident response, vendor management (Razorpay, Cloudflare Turnstile, Anthropic, AWS SES), data retention and disposal, risk assessment, onboarding and offboarding, security training. Business continuity is started in [disaster-recovery.md](disaster-recovery.md).
- Apply the scoped deploy role from the bootstrap (the deploy role is still `PowerUserAccess` until bootstrap is applied).
- Choose an auditor and an evidence-collection tool; run a Type I first, then start the Type II observation window.
