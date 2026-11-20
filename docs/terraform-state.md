# Terraform state: how it is kept, and how to fix it

## How it is set up

| Stack | Where its state lives | Key |
|---|---|---|
| `infrastructure/bootstrap` (state bucket, GitHub deploy roles) | the state bucket it creates, after the first apply (see below) | `bootstrap/terraform.tfstate` |
| `infrastructure/dns` (ad-hoc DNS records, [dns.md](dns.md)) | the same bucket | `rootslocker/dns/terraform.tfstate` |
| `infrastructure/envs/dev`, `staging`, `production` | the same bucket | `rootslocker/<env>/terraform.tfstate` (fixed in each environment's `main.tf`) |

- **Bucket** `rootslocker-terraform-state-<account id>`: versioned, KMS-encrypted, public access blocked. Every earlier version of a state file can be restored.
- **Locking:** Terraform locks the state with an S3 lock file (`<key>.tflock`, set by `use_lockfile`, Terraform 1.11 or newer) next to the state object. No lock table is used. The DynamoDB table `rootslocker-terraform-locks` that the bootstrap still creates is left over from the earlier setup and is not used for locking.
- **Do not also set `dynamodb_table`.** Mixing both lock styles leaves the old DynamoDB checksum out of date. The workflows pin Terraform 1.11.4; every root requires 1.11 or newer.
- **Protected from deletion:** the bucket, KMS key, lock table and OIDC provider have `prevent_destroy`, so a stray `terraform destroy` or a removed block fails instead of deleting the state of every environment.
- **One account, one set:** each AWS account has its own bucket, table and bootstrap. Production lives in its own account.

`TF_BACKEND_HCL` (a GitHub environment variable, per environment) must contain exactly:

```
bucket         = "rootslocker-terraform-state-<account id>"
region         = "ap-south-1"
use_lockfile   = "true"
```

No `key` (the environment fixes it) and no `dynamodb_table`. A checkout that was initialised with the old lock-table settings needs `terraform init -reconfigure -backend-config=backend.hcl` once (CI starts from a clean checkout, so it is not affected). `scripts/check-backend-hcl.sh` runs first in the deploy, shop-publish and plan workflows and stops with a clear message if the settings are wrong.

## First bootstrap in a new account

```bash
cd infrastructure/bootstrap
terraform init && terraform apply -var 'environments=["dev","staging"]'      # local state, only this once
cp backend.tf.example backend.tf
cp backend.hcl.example backend.hcl                                            # fill in the account id; not committed
terraform init -migrate-state -backend-config=backend.hcl                    # answer "yes" to copy the state
rm -f terraform.tfstate terraform.tfstate.backup                              # the copy in the bucket is now the only one
```

Commit `backend.tf`. After this, the bootstrap state cannot be lost with a laptop. `backend.tf` only holds the fixed settings (key and encryption); every later `terraform init` in this folder must pass `-backend-config=backend.hcl`, otherwise Terraform asks for the bucket.

## Provider lock files

Every Terraform root (`envs/dev`, `envs/staging`, `envs/production`, `bootstrap`, `dns`) has a committed `.terraform.lock.hcl`. It pins the exact provider versions and their hashes, so every `terraform init` (CI and laptops) installs the same providers. Without it, versions float within the constraints and a deploy can change behaviour on its own.

- The hashes cover Linux and macOS on both amd64 and arm64 (`linux_amd64` is what CI uses). If you add a platform, or a provider changes, regenerate them in that root: `terraform providers lock -platform=linux_amd64 -platform=linux_arm64 -platform=darwin_amd64 -platform=darwin_arm64`.
- Dependabot's Terraform updates change the lock file together with the constraint.
- Commit lock-file changes with the infrastructure change that needs them.
- `terraform init -upgrade` moves a root to the newest allowed provider and rewrites its lock file; do that deliberately, then plan before applying.

## "state data in S3 does not have the expected content"

This only happens with a backend that still sets `dynamodb_table` (S3-lock-file backends keep no checksum): the checksum in DynamoDB is out of date compared with the state in S3 (usually after a run that locked in another way). Check, then repair, with the doctor script (it changes nothing unless you pass `--apply`):

```bash
scripts/tf-state-doctor.sh dev
```

It prints the latest state (serial, Terraform version, number of resources), the last versions in the bucket and both checksums. If the latest state is the one you expect, repair it (it asks you to type the environment name, and refuses while the state is locked):

```bash
scripts/tf-state-doctor.sh dev --apply
```

If the latest state is **not** what you expect (very few resources, an old date), do not repair: restore the right version first (below).

## Restore an earlier version of a state file

```bash
aws s3api list-object-versions --bucket <bucket> --prefix rootslocker/dev/terraform.tfstate --query 'Versions[].[VersionId,LastModified,Size]' --output table
aws s3api get-object --bucket <bucket> --key rootslocker/dev/terraform.tfstate --version-id <VersionId> restored.tfstate
aws s3 cp restored.tfstate s3://<bucket>/rootslocker/dev/terraform.tfstate
scripts/tf-state-doctor.sh dev --apply        # store the checksum of the restored file
```

## The state is gone but the resources exist

Never `apply` to "recreate" them: it either fails with "already exists" or creates duplicates. Import each resource into the new state, then `terraform plan` until it shows **no creates** for things that already exist.

```bash
terraform import '<address>' '<id>'
```

- **Bootstrap** (addresses and ids as in `infrastructure/bootstrap/main.tf`): `aws_s3_bucket.state` and the four `aws_s3_bucket_*.state` resources (id = bucket name), `aws_kms_key.state` (key id from `aws kms describe-key --key-id alias/rootslocker-terraform-state`), `aws_kms_alias.state` (`alias/rootslocker-terraform-state`), `aws_dynamodb_table.locks` (`rootslocker-terraform-locks`), `aws_iam_openid_connect_provider.github` (its ARN), and per environment `aws_iam_role.deploy["<env>"]` (`rootslocker-github-deploy-<env>`), `aws_iam_role_policy.deploy_services["<env>"]` (`<role>:manage-rootslocker-services`), `aws_iam_role_policy.deploy_iam["<env>"]` (`<role>:manage-rootslocker-roles`).
- **A hosted zone that already exists** (so the bootstrap must not create a second one): list its name in `hosted_zone_names` and import it first: `terraform import 'aws_route53_zone.main["rootslocker.com"]' <zone id>` (find the id with `aws route53 list-hosted-zones-by-name --dns-name rootslocker.com`). Then `terraform plan` shows no create. Zones listed but not yet imported will be created, so list only the names you want created or imported.
- **A single record that exists but is not in the state** (for example a Route 53 alias): `terraform import 'module.stack.module.cdn.aws_route53_record.alias["web"]' <zone id>_<name>_<type>`.
- Run these from the stack's directory after `terraform init -backend-config=backend.hcl`.

## Rules

1. Read every plan. A plan that **creates** something that already exists, or **destroys** anything in production, is a stop sign.
2. One state key per environment. Two stacks in one AWS account must not create the same global resource (an SES domain identity and its `bounce.` records exist once per account: give each environment its own `mail_domain`).
3. Do not run Terraform by hand against an environment while the pipeline is running; the lock will stop you, and breaking a lock needs a person who knows why.
4. Never delete the state bucket, the lock table or the KMS key. Deletion needs a deliberate change that removes `prevent_destroy` and a second pair of eyes.
