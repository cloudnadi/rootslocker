# Applying bootstrap changes: the scoped deploy role and the security baseline

`infrastructure/bootstrap` is applied by hand, once per AWS account, with an administrator login. Two changes are merged but **not applied anywhere** until someone runs it:

1. **Scoped deploy roles** (PR #64): the GitHub deploy roles lose `PowerUserAccess` and get a list of the AWS services the stacks use (`manage-rootslocker-services`).
2. **Security baseline** (PR #68, opt-in): CloudTrail, GuardDuty and AWS Config, each with its own switch.

Do the non-production account (dev and staging, `360241254760`) first, and production (`537987988238`) only after that has worked. Nothing here is applied by CI.

## 0. Look before you change anything

```bash
scripts/bootstrap-precheck.sh      # read-only; run it with credentials for each account in turn
```

It tells you which account you are in, whether each deploy role already has the scoped policy, and what CloudTrail, GuardDuty and AWS Config already exist. It also prints the exact `-var enable_...=false` switches that add only what the account is missing.

## 1. The scoped deploy role (PR #64)

Before applying, the repository already checks that the service list covers everything the environment Terraform uses (`scripts/check-deploy-role-coverage.sh`, run in CI). That is service-level only: a missing individual action still shows up as `AccessDenied` in a deploy.

```bash
cd infrastructure/bootstrap
terraform init -backend-config=backend.preprod.hcl        # production account: backend.production.hcl
terraform plan                                             # production account: add -var 'environments=["production"]'
```

Pass the **same `-var` values you used for the original apply** (for example `hosted_zone_names`, `dnssec_zone_names`, `environments`). If a variable is missing, Terraform will plan to remove things the earlier apply created (the hosted zones and keys have `prevent_destroy`, so it will refuse, but read the plan anyway).

**The plan should contain only:** for each environment in that account, `aws_iam_role_policy_attachment.deploy["<env>"]` destroyed (the `PowerUserAccess` attachment) and `aws_iam_role_policy.deploy_services["<env>"]` created. If anything else is in the plan, stop and find out why.

Apply when no deploy is running: the old attachment is removed and the new policy added in the same run, so a deploy that starts during the apply can fail for a moment.

```bash
terraform apply
```

Verify, in this order:
1. Re-run `scripts/bootstrap-precheck.sh`: each role should say `APPLIED`.
2. Run the **Terraform plan** workflow for staging (or run a plan by hand for dev). `AccessDenied` names the missing action: add its service to `deploy_services` in `bootstrap/main.tf` and apply again.
3. Only then repeat in the production account.

**Rollback** (one command, takes effect at once): `aws iam attach-role-policy --role-name rootslocker-github-deploy-<env> --policy-arn arn:aws:iam::aws:policy/PowerUserAccess`, then fix `bootstrap/main.tf` and re-apply.

## 2. The security baseline (PR #68)

The baseline is off until you pass `-var enable_security_baseline=true`. Each service has a switch (default on, only used when the baseline is on):

| Switch | Adds | Turn off when |
| --- | --- | --- |
| `enable_cloudtrail` | Multi-region trail with log-file validation, encrypted with a customer-managed key, in a versioned TLS-only bucket (kept `security_log_retention_days`, 365 by default) | The account or AWS Organization already has a multi-region trail (a second one is a second billed copy) |
| `enable_guardduty` | GuardDuty in the region, plus e-mail alerts for findings of medium severity or higher | GuardDuty is already enabled, for example by the Organization |
| `enable_config` | AWS Config recorder, a log bucket and ten managed rules, with e-mail alerts when a rule turns non-compliant | A Config recorder already exists in the region |

`security_alert_emails` lists who is alerted; it only matters when GuardDuty or Config is enabled, and each address must confirm the subscription e-mail AWS sends.

```bash
terraform plan  -var enable_security_baseline=true -var 'security_alert_emails=["rootslocker@gmail.com"]'   # plus the switches the precheck suggested
terraform apply -var enable_security_baseline=true -var 'security_alert_emails=["rootslocker@gmail.com"]'
```

With all three on, the plan adds 38 resources and nothing else. Keep passing the same `-var` values on every later apply, or Terraform will plan to remove the baseline (the log buckets are protected with `prevent_destroy`, so that fails loudly rather than deleting evidence). Putting them in a `terraform.tfvars` in `infrastructure/bootstrap` is the simplest way to keep them.

Verify:
```bash
aws cloudtrail get-trail-status --name rootslocker-account-trail --query IsLogging --region ap-south-1
aws guardduty list-detectors --region ap-south-1
aws configservice describe-configuration-recorder-status --region ap-south-1
aws configservice describe-compliance-by-config-rule --query 'ComplianceByConfigRules[].[ConfigRuleName,Compliance.ComplianceType]' --output text --region ap-south-1
aws guardduty create-sample-findings --region ap-south-1 --detector-id <id> --finding-types Recon:EC2/PortProbeUnprotectedPort   # should e-mail you; sample findings are marked as such
```
Trail log files start arriving in the bucket within about 15 minutes. A rule that shows `NON_COMPLIANT` is a finding about the account, not a failure of the apply.

### Recommendation
- **Production account:** enable what is missing. It holds the customer data, and an audit trail plus threat detection is the least an auditor will look for.
- **Non-production account:** CloudTrail and GuardDuty are cheap and worth having; AWS Config (billed per recorded change and rule evaluation) is optional there.
- Check the current AWS pricing for your usage before enabling; cost depends on activity and I have not estimated it.

Both changes are still unapplied until you run them. After they are applied, update the checklist in [soc2-readiness.md](soc2-readiness.md).
