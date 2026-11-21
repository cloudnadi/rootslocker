# Environment lifecycle

Each environment (`dev`, `staging`, `production`) is a complete, isolated stack with its own Terraform state, KMS key, table, buckets, user pools, functions and distributions (`infrastructure/stack`, instantiated by `infrastructure/envs/<env>`). This page is the map; the detail lives in the pages it links to.

| Stage | How | Where it is described |
| --- | --- | --- |
| Create | Bootstrap the AWS account once, then apply the environment | [deployment.md](deployment.md) sections 1 to 5 |
| Update | Push to `main` (CI/CD), or apply and deploy by hand | [deployment.md](deployment.md#6-cicd-github-actions) |
| Release to production | Ordered checklist; production is deployed by a manual workflow run | [production-checklist.md](production-checklist.md) |
| Inspect | `terraform output`, state tools | below and [terraform-state.md](terraform-state.md) |
| Decommission | `scripts/decommission-environment.sh` | below |

## Create

1. **Once per AWS account:** apply `infrastructure/bootstrap` (state bucket, lock table, GitHub OIDC provider and one deploy role per environment). Move its state into the bucket afterwards ([terraform-state.md](terraform-state.md#first-bootstrap-in-a-new-account)).
2. **Per environment:** copy `terraform.tfvars.example` and `backend.hcl.example` in `infrastructure/envs/<env>/`, fill in the domains and the state bucket, then `terraform init -backend-config=backend.hcl` and `terraform apply`. The public hosted zone must exist in the account first ([dns.md](dns.md)).
3. **Build and publish the frontend:** `scripts/deploy-frontend.sh <env>` builds the static site with the Terraform outputs and syncs it to the web bucket.
4. **Create the first admin user** and enrol MFA ([deployment.md](deployment.md#5-create-administrators)).
5. **Configure** secrets (payments, Anthropic, Turnstile are created as `PLACEHOLDER` values; set the real ones out of band) and the business data in Admin, then work through the go-live lists.

Every variable involved is listed in [configuration.md](configuration.md).

## Inspect

```bash
terraform -chdir=infrastructure/envs/<env> output -json stack     # URLs, bucket, distribution, pool and client IDs, table name
scripts/tf-state-doctor.sh <env>                                  # state vs lock-table checksum (read-only without --apply)
```

## Decommission

Use `scripts/decommission-environment.sh` to remove one **dev or staging** environment completely, frontend and infrastructure. Production is refused by the script on purpose.

```bash
scripts/decommission-environment.sh staging              # dry run: prints the destroy plan, changes nothing
scripts/decommission-environment.sh staging --destroy    # asks you to type the environment name
```

What `--destroy` does, in order:

1. Checks you are in the account that owns the environment's state, and that the state exists.
2. Builds `backend/dist` if it is missing (Terraform reads the Lambda bundles even to destroy).
3. Takes a DynamoDB on-demand backup and waits for it (skip with `--no-backup`). A failed backup stops everything.
4. Empties the web bucket and invalidates CloudFront.
5. Applies a saved `terraform plan -destroy`.
6. Looks for resources still tagged `Project=rootslocker`, `Environment=<env>` in `ap-south-1` and `us-east-1`, and for leftover secrets.
7. With `--purge-state`, also deletes the state file (all versions) and its lock-table checksum.

`--yes --confirm <env>` skips the prompt for non-interactive use.

**Not covered by the script**, to do by hand afterwards:

- Delete the GitHub `<env>` and `<env>-plan` environments and their variables.
- Remove the environment from the workflows so CI stops targeting it.
- Drop it from `var.environments` in `infrastructure/bootstrap` (this deletes its deploy role).
- Remove any NS delegation from the parent domain.
- Delete the final DynamoDB backup when you no longer need it (`aws dynamodb list-backups --table-name <table>`).
- Remove `infrastructure/envs/<env>` from the repository if it will not be recreated.

The shared state bucket, lock table, OIDC provider and hosted zones are protected with `prevent_destroy` and are not touched.
