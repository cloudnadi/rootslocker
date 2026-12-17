# Deployment

## 1. Prerequisites

- AWS account(s) — recommended: one for production, one for dev/staging.
- A Route 53 **public** hosted zone for your domain (e.g. `rootslocker.com`) in the same AWS account as the environment. If the account has none, the bootstrap can create one or several (`-var 'hosted_zone_names=["rootslocker.com"]'`, or a list such as `["dev.rootslocker.com","stg.rootslocker.com"]`); then point each domain's name servers at its zone's (outputs `hosted_zone_ids` and `hosted_zone_name_servers`, one entry per zone). Check first: `aws route53 list-hosted-zones-by-name --dns-name rootslocker.com`.
- Terraform ≥ 1.6, Node 22, AWS CLI v2.

## 2. Bootstrap (once per AWS account)

```bash
# non-prod account
export AWS_PROFILE=cn
cd infrastructure/bootstrap
rm -rf .terraform .terraform.lock.hcl
terraform init -backend-config=backend.preprod.hcl --migrate-state
terraform apply -var 'environments=["staging"]' -var 'hosted_zone_names=["stg.rootslocker.com"]' -var enable_security_baseline=true -var 'security_alert_emails=["rootslocker@gmail.com"]'
cd ../..

# production account
export AWS_PROFILE=rl-prd
cd infrastructure/bootstrap
rm -rf .terraform .terraform.lock.hcl
terraform init -backend-config=backend.production.hcl --migrate-state
terraform apply -var 'environments=["production"]' -var 'hosted_zone_names=["rootslocker.com"]' -var enable_security_baseline=true -var 'security_alert_emails=["rootslocker@gmail.com"]'
cd ../..

```

Outputs: state bucket, lock table, GitHub OIDC deploy-role ARNs and (when created) the hosted zone id and name servers.

The bootstrap's own state must be moved into the state bucket straight after the first apply, and the Terraform state settings have rules: see [terraform-state.md](terraform-state.md).

If a deploy fails with "Not authorized to perform sts:AssumeRoleWithWebIdentity", compare the "Show OIDC claims (diagnostic)" step of the deploy job with the role's trust policy. GitHub can put the owner and repository IDs into the token subject (`repo:owner@<ownerId>/name@<repoId>:environment:dev`). The role trusts both that and the plain form; the IDs are the `github_owner_id` and `github_repository_id` variables in `infrastructure/bootstrap/main.tf`. After changing them, re-run the bootstrap `terraform apply` above.

Records that do not belong to an environment (verification TXT, partner MX, delegations, CAA, and so on) are managed by their own stack: see [dns.md](dns.md).

Optional but recommended once per account: the CloudTrail, GuardDuty and AWS Config security baseline (`-var enable_security_baseline=true`), described in [soc2-readiness.md](soc2-readiness.md#turning-on-the-security-baseline).

## 3. Configure each environment

```bash
cd infrastructure/envs/dev
cp backend.hcl.example backend.hcl            # fill in the state bucket name (keep local, not committed)
cp terraform.tfvars.example terraform.tfvars  # domains, sender, alarm e-mails
```

## 4. First deploy (manual)

> **First apply:** leave `cognito_email_via_ses = false`. Cognito refuses an SES identity that is not
> verified yet. After the apply, wait until SES shows the domain as **Verified** (DKIM, usually minutes),
> set `cognito_email_via_ses = true` in `terraform.tfvars` and apply again. Also request **SES production
> access** — until then SES only delivers to verified addresses.

```bash
export AWS_PROFILE=cn
npm ci
npm run build --workspace backend
cd infrastructure/envs/dev
terraform init -backend-config=backend.hcl --migrate-state
terraform plan
terraform apply --auto-approve
cd ../../.. && TURNSTILE_SITE_KEY=0x4AAAAAAGE1nVpaAmlR3a0a scripts/deploy-frontend.sh dev 
WEB_URL=https://dev.rootslocker.com API_URL=https://api.dev.rootslocker.com node tests/smoke/smoke.mjs
```

```bash
export AWS_PROFILE=cn
npm ci
npm run build --workspace backend
cd infrastructure/envs/staging
terraform init -backend-config=backend.hcl --migrate-state
terraform plan
terraform apply --auto-approve
cd ../../.. && TURNSTILE_SITE_KEY=0x4AAAAAAGE3NMQPxbIe1_ln scripts/deploy-frontend.sh staging 
WEB_URL=https://stg.rootslocker.com API_URL=https://api.stg.rootslocker.com node tests/smoke/smoke.mjs
```

```bash
export AWS_PROFILE=rl-prd
npm ci
npm run build --workspace backend
cd infrastructure/envs/production
terraform init -backend-config=backend.hcl --migrate-state
terraform apply
cd ../../.. && TURNSTILE_SITE_KEY=0x4AAAAAAGE3RslvyXpnBY-b scripts/deploy-frontend.sh production 
WEB_URL=https://rootslocker.com API_URL=https://api.rootslocker.com node tests/smoke/smoke.mjs
```

## 5. Create administrators

Admins are never self-registered. Create the **first Super Admin** with the AWS CLI (once per
environment):

### 1. Dev

```bash
POOL=$(terraform -chdir=infrastructure/envs/dev output -json stack | jq -r .admin_pool_id)
aws cognito-idp admin-create-user --user-pool-id "$POOL" --username hello@rootslocker.com \
  --user-attributes Name=email,Value=hello@rootslocker.com Name=email_verified,Value=true Name=name,Value="Hello RootsLocker" --region ap-south-1
aws cognito-idp admin-add-user-to-group --user-pool-id "$POOL" --username hello@rootslocker.com --group-name SUPER_ADMIN --region ap-south-1
```

### 2. Staging

```bash
POOL=$(terraform -chdir=infrastructure/envs/staging output -json stack | jq -r .admin_pool_id)
aws cognito-idp admin-create-user --user-pool-id "$POOL" --username hello@rootslocker.com \
  --user-attributes Name=email,Value=hello@rootslocker.com Name=email_verified,Value=true Name=name,Value="Hello RootsLocker" --region ap-south-1
aws cognito-idp admin-add-user-to-group --user-pool-id "$POOL" --username hello@rootslocker.com --group-name SUPER_ADMIN --region ap-south-1
```

### 3. Production

```bash
POOL=$(terraform -chdir=infrastructure/envs/production output -json stack | jq -r .admin_pool_id)
aws cognito-idp admin-create-user --user-pool-id "$POOL" --username hello@rootslocker.com \
  --user-attributes Name=email,Value=hello@rootslocker.com Name=email_verified,Value=true Name=name,Value="Hello RootsLocker" --region ap-south-1
aws cognito-idp admin-add-user-to-group --user-pool-id "$POOL" --username hello@rootslocker.com --group-name SUPER_ADMIN --region ap-south-1
```

The user receives a temporary password, must set a new one and enrol a TOTP authenticator at
first sign-in. Everyone else is then invited from **Admin → Staff** (see the admin guide).
Grant `SUPER_ADMIN` to as few people as possible.

## 6. CI/CD (GitHub Actions)

Deployment is **off by default**. Turn it on only after steps 1–5 work manually: set the repository
variable `DEPLOY_ENABLED=true` (Settings → Secrets and variables → Actions → Variables). Until then,
pushes to `main` run CI only and the Deploy workflow reports "Deployment skipped".

```
Pull request → Lint → Type check → Unit tests → Security scan → Build → Integration (DynamoDB Local) → E2E
             → Terraform fmt/validate (+ plan for staging when infrastructure changes)
main         → deploy staging → smoke tests                                                     (dev is not deployed by the pipeline)
Run workflow → deploy production → smoke tests   (Actions → Deploy → Run workflow on main or a release tag: target production, type "production")
```

**Production is deployed by hand.** A push to `main` deploys staging only. When staging is green, open Actions → Deploy → Run workflow, choose `main` or a release tag such as `v1.5.0`, target `production` and type `production` in the confirmation box. The run fails with an error for any other branch or a wrong confirmation. This is the approval gate because this repository is on a GitHub plan without required reviewers on environments (see [soc2-readiness.md](soc2-readiness.md#github-settings)); if you move to a plan that has them, add reviewers to `production` as well.

Create GitHub **Environments** `dev`, `staging`, `production` (required reviewers on
`production` only where the plan supports them) and `staging-plan` (`dev` and `dev-plan` are needed only if you deploy or plan dev by hand). Per environment set variables:

| Variable | Value |
| --- | --- |
| `AWS_DEPLOY_ROLE_ARN` | from bootstrap output |
| `TF_BACKEND_HCL` | contents of `backend.hcl` |
| `TF_VARS` | contents of `terraform.tfvars` |

The `staging-plan` environment needs the same three variables (they reuse the environment's deploy role).

`scripts/setup-github.sh` creates these environments and sets these variables for you with the GitHub CLI, taking the values from the repository (`backend.hcl`, `terraform.tfvars`, and the account id in the state bucket name for the role ARN). It is a dry run until you pass `--apply`, checks `backend.hcl` with the same check the workflows run, and can also turn deployments on (`--deploy-enabled true`), add required reviewers and branch limits to environments, and enable the repository security features. There are no GitHub secrets to set: the workflows use OIDC and read only variables. See `scripts/setup-github.sh --help`.
If a variable is missing, the deploy job stops at its **Preflight** step and names it.

No AWS keys are stored in GitHub (OIDC).

**Publish shop and Can I ship pages** (`.github/workflows/publish-shop.yml`, run manually) rebuilds and uploads the
frontend only, for one environment, so products added since the last deploy get their pre-rendered
pages, and the "Can I send X to Y?" pages follow the current checker rules (see
[ship-check.md](ship-check.md#can-i-send-x-to-y-pages)). The job summary lists the topic pages published and skipped.
It uses the same environment variables as the deploy (`AWS_DEPLOY_ROLE_ARN`, `TF_BACKEND_HCL`).
Every frontend build reads the API's product list and checker rules (`frontend/scripts/snapshot-catalog.mjs`,
`snapshot-ship-check.mjs`), so the API must be reachable from where you build.

**Releases** (`.github/workflows/release.yml`, run manually on `main`) tag the head of `main` as the next
`vMAJOR.MINOR.PATCH` and publish a GitHub release. Each deploy shows its release, commit and environment at the bottom
of the admin sidebar. See [releases.md](releases.md).

> A fuller, ordered checklist for the production release is in [production-checklist.md](production-checklist.md).

## Go-live checklist

- [ ] **Warehouse address** set in Admin → Configuration (dashboard warns while it is the placeholder).
- [ ] **Exchange rates**: daily auto-update on (Admin → Configuration), margin and hold threshold agreed; run "Update rates now" once after the first deploy.
- [x] **Carrier rate cards** entered: FedEx and India Post are validated in `shared/src/data/rate-card.json`.
- [ ] **Rate card renewals**: FedEx expires 31 Dec 2026, India Post 15 Jan 2027 (otherwise customers see "quote required").
- [ ] **Country restrictions** and product restriction flags reviewed by someone qualified in customs/import rules.
- [ ] **Business & legal details** (legal name, registered address, grievance officer, jurisdiction) set in Admin → Configuration — they appear on the legal pages.
- [ ] **Legal pages** (Terms, Privacy, Shipping, Refund, Cancellation, Restricted Products, Customs & Duties, Personal Shopping Terms, Locker Terms, Data Processing) reviewed by a lawyer. The site shows built-in drafts written for RootsLocker until an admin saves a reviewed version under Content.
- [ ] **SES production access** requested (new accounts are sandboxed) and DKIM verified; then `cognito_email_via_ses = true`.
- [ ] **Team alert recipients** for website enquiries set in Admin → Configuration → Website enquiry e-mails.
- [ ] **Payments**: Razorpay keys and webhook configured and `payment_provider = "RAZORPAY"` (see `docs/payments.md`), or MANUAL instructions agreed with finance.
- [ ] Admin users created with least-privilege roles; MFA enrolled.
- [ ] Alarm e-mail subscriptions confirmed.
- [ ] Security contact e-mail configured; privacy notice covers data processing locations (India region).

## Rollback

- Frontend: re-run `deploy-frontend.sh` from the previous commit (S3 sync + invalidation).
- Backend/infrastructure: re-run the deploy workflow on the previous commit (`workflow_dispatch`).
- Data: DynamoDB point-in-time recovery (35 days) restores to a new table.

## Decommissioning an environment

`scripts/decommission-environment.sh <dev|staging>` removes one environment completely: the frontend (web bucket, CloudFront) and all Terraform-managed infrastructure. Production is refused on purpose.

```bash
scripts/decommission-environment.sh staging              # dry run: prints the destroy plan, changes nothing
scripts/decommission-environment.sh staging --destroy    # asks you to type the environment name
```

With `--destroy` it takes a DynamoDB on-demand backup first (skip with `--no-backup`), empties the web bucket, runs `terraform destroy`, then checks for leftover tagged resources. `--purge-state` also deletes the environment's Terraform state; `--yes --confirm <env>` is for non-interactive use. It needs AWS credentials for the account that holds the environment.

Afterwards, do by hand: delete the GitHub `<env>` and `<env>-plan` environments and their variables, remove the environment from the workflows, drop it from `var.environments` in `infrastructure/bootstrap` (deletes its deploy role), and remove any parent-domain NS delegation.
