# Backup and disaster recovery

What can be recovered, how, and how fast. The mechanisms below exist in the Terraform today. The recovery **targets** are proposals for the business owner to confirm, and none of the restore steps has been rehearsed yet: the first restore test (see the end of this page) is what turns this page from a plan into evidence.

## What is protected and how

| Asset | Mechanism | Window | Notes |
| --- | --- | --- | --- |
| Application data (DynamoDB table `rootslocker-<env>-main`) | Point-in-time recovery | 35 days, to the second | Restores into a **new** table. Production also has deletion protection. |
| Customer uploads (S3 `rootslocker-<env>-uploads`) | Versioning | Noncurrent versions kept 90 days | Dev and staging buckets are force-destroyable. |
| Terraform state | Versioned, KMS-encrypted state bucket, lock table | All versions kept | See [terraform-state.md](terraform-state.md). `prevent_destroy` on the bucket, key and table. |
| Secrets (Secrets Manager) | Recovery window on delete | 30 days in production, none in dev and staging | Real payment, Anthropic and Turnstile keys are set out of band, so keep them in the team's password manager too. |
| Encryption keys (KMS) | Rotation on, 30-day deletion window | 30 days | |
| Code and infrastructure definitions | Git and Terraform | n/a | Lambdas, API, CDN, WAF, Cognito pools are rebuilt by applying Terraform and deploying from the repository. |
| Frontend | Rebuilt from Git | n/a | `scripts/deploy-frontend.sh <env>`. |
| Audit evidence (CloudTrail, Config, WAF and API logs) | Versioned buckets and log groups, 365-day retention | 1 year | The CloudTrail and Config buckets exist only when the security baseline is enabled ([soc2-readiness.md](soc2-readiness.md)). |

**Not protected:** the **Cognito user pools** have no native backup. If a pool were deleted, customer profiles survive in DynamoDB but passwords and MFA enrolments do not, and customers would have to reset their passwords. Production pools have deletion protection; dev and staging do not. Consider a periodic export of user attributes (`aws cognito-idp list-users`) if recovering sign-ins quickly matters.

## Proposed targets (to confirm)

| Scenario | Proposed RPO (data loss) | Proposed RTO (time to recover) | How |
| --- | --- | --- | --- |
| Bad deploy | 0 | 1 hour | Redeploy the previous commit ([deployment.md](deployment.md#rollback)) |
| Data corruption or accidental deletion in DynamoDB | A few minutes (PITR is continuous) | 4 hours | Restore to a new table, verify, then copy back or cut over |
| Deleted or overwritten upload | 0 | 1 hour | Restore the object version |
| Lost Terraform state | 0 | 4 hours | Restore the previous state version |
| Loss of the AWS region (ap-south-1) | Not covered | Not covered | Single-region today; a multi-region design is a separate decision |

## Runbooks

Run restores against the environment in question with that account's credentials. Do the first rehearsal on staging.

**Restore DynamoDB to a point in time** (into a new table; the original is not touched):

```bash
aws dynamodb restore-table-to-point-in-time --region ap-south-1 \
  --source-table-name rootslocker-staging-main \
  --target-table-name rootslocker-staging-main-restore \
  --restore-date-time 2026-11-20T06:00:00Z          # or --use-latest-restorable-time
aws dynamodb describe-table --region ap-south-1 --table-name rootslocker-staging-main-restore \
  --query 'Table.[TableStatus,ItemCount]'
```

Verify the restored table (item counts, a few known customers and shipments) before touching production data. To recover a few records, copy only those items back into the live table. A full cutover means pointing the Lambdas' `TABLE_NAME` at the restored table and then reconciling Terraform (import the restored table, retire the old one); that path is **not rehearsed**, so practise it on staging before relying on it. Restored tables do not copy TTL, alarms or deletion protection; re-apply Terraform to the new table.

**Restore an upload** (a deleted or overwritten object):

```bash
aws s3api list-object-versions --bucket rootslocker-staging-uploads --prefix <key>
aws s3api copy-object --bucket rootslocker-staging-uploads --key <key> \
  --copy-source "rootslocker-staging-uploads/<key>?versionId=<VersionId>"
```

**Restore Terraform state:** follow [terraform-state.md](terraform-state.md#restore-an-earlier-version-of-a-state-file).

**Restore a deleted secret** (production only, within 30 days): `aws secretsmanager restore-secret --secret-id rootslocker-production/<name>`.

**Rebuild an environment from nothing:** apply `infrastructure/envs/<env>`, deploy the frontend, create the first admin ([deployment.md](deployment.md)), restore the data into the new table, and set the real secrets.

## Restore test (to schedule)

Evidence for the auditor is a record that a restore worked, so do this at least once a year (quarterly is better) and keep the record. `scripts/restore-test.sh staging --run` does the DynamoDB part (restores into a new table, verifies it, times it, deletes it) and prints the record below ready to paste; without `--run` it only checks that recovery is enabled. It never writes to the source table.

- [ ] Date, environment and person
- [ ] Source table and restore time chosen
- [ ] Time from the restore command to a verified table (this is the measured RTO)
- [ ] What was checked in the restored data, and the result
- [ ] The restored table deleted afterwards
- [ ] Problems found and fixes made to this page
