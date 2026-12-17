# Troubleshooting

Symptoms we have hit, with the cause and the fix. Most come from deploying or building; for state problems the detailed procedures are in [terraform-state.md](terraform-state.md).

## Build and local development

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Could not snapshot the shop catalogue from http://localhost:4000: fetch failed` during `npm run build -w frontend` | The frontend build reads the API's product and legal pages (`frontend/scripts/snapshot-catalog.mjs`, `snapshot-content.mjs`) and the API is not running. | Start `npm run dev:api` first, or point `NEXT_PUBLIC_API_URL` at a reachable API (the default is `http://localhost:4000`). In CI the E2E job starts the local API before building. |
| `Both UserPoolId and ClientId are required` while pre-rendering `/forgot-password/` | The build ran in `cognito` auth mode without the pool IDs. | Locally, build with `NEXT_PUBLIC_AUTH_MODE=local-dev`, or use `npm run build:e2e -w frontend`. For a deployed build use `scripts/deploy-frontend.sh <env>`, which sets them from Terraform. |
| Terraform `data.archive_file` cannot find `backend/dist/<function>` | The Lambda bundles are not built; Terraform reads them even for `plan` and `destroy`. | `npm run build --workspace backend` before running Terraform. |
| Sign-in code in local mode | Local auth is simulated. | The verification code is `123456`; see [local-development.md](local-development.md). |
| "Can I ship this?" results all say "needs review" | The Anthropic key is a `PLACEHOLDER` (or, locally, `ANTHROPIC_API_KEY` is unset and the keyword matcher is used). | Set the real key in the `rootslocker-<env>/anthropic` secret ([configuration.md](configuration.md#4-secrets-aws-secrets-manager)). |

## Terraform and state

| Symptom | Cause | Fix |
| --- | --- | --- |
| `state data in S3 does not have the expected content` | A backend that still sets `dynamodb_table` has an out-of-date checksum in the lock table (S3-lock-file backends keep none). | Remove `dynamodb_table` from the backend settings and use `use_lockfile`. If you must repair it, run `scripts/tf-state-doctor.sh <env>`; if the latest state is the one you expect, repair with `--apply`. Never delete the state. See [terraform-state.md](terraform-state.md). |
| `Unsupported argument` for `use_lockfile`, or `Unsupported Terraform Core version` | Terraform older than 1.11 (the workflows pin 1.11.4; the roots require 1.11 or newer). | Upgrade Terraform locally (`terraform version`); `scripts/check-backend-hcl.sh` flags a wrong backend file. |
| Deploy stops at **Preflight** naming missing variables | The GitHub environment lacks `AWS_DEPLOY_ROLE_ARN`, `TF_BACKEND_HCL` or `TF_VARS`. | Set them on the environment (and on `<env>-plan`); see [configuration.md](configuration.md#5-github-repository-and-environment-variables). |
| `Not authorized to perform sts:AssumeRoleWithWebIdentity` | The token subject GitHub sends does not match the role's trust policy (it can include the owner and repository IDs). | Compare the **Show OIDC claims** step of the deploy job with the role's trust policy; the bootstrap trusts both forms. See [deployment.md](deployment.md#2-bootstrap-once-per-aws-account). |
| `Email identity … already exists` or `record set … already exists` | Two stacks in one account use the same `mail_domain`. | Give each environment in an account its own mail domain, or `terraform import` the record that already belongs to the stack. |
| `AccessDenied` for a service during apply with the deploy role | The deploy role is limited to the services listed in `infrastructure/bootstrap/main.tf`. | Add the service there and re-apply the bootstrap. |
| Destroying an environment fails on the table or user pools | Production has deletion protection on. | Intended. Dev and staging do not; the decommission script refuses production ([environments.md](environments.md#decommission)). |

## Deployed site

| Symptom | Cause | Fix |
| --- | --- | --- |
| Old pages after a deploy | CloudFront cache. | `scripts/deploy-frontend.sh` invalidates `/*`; if you synced by hand, run `aws cloudfront create-invalidation`. |
| A newly added product has no page | Product pages are pre-rendered at build time from the API's list. | Run the **Publish shop and Can I ship pages** workflow for that environment ([deployment.md](deployment.md#6-cicd-github-actions)). |
| Payments show as manual | A value in the `payment-providers` secret is still `PLACEHOLDER`. | Set the real Razorpay keys ([payments.md](payments.md)). |
| Sign-up codes or resets are not delivered | `cognito_email_via_ses` is still `false`, or SES is in sandbox mode. | Verify the SES identity, request production access, then set `cognito_email_via_ses = true` and apply. |
| Forms show no bot check | `NEXT_PUBLIC_TURNSTILE_SITE_KEY` was empty at build time. | Rebuild with `TURNSTILE_SITE_KEY=<key> scripts/deploy-frontend.sh <env>`, then set the secret ([bugfixes/BUG-002.md](bugfixes/BUG-002.md)). |
| Search engines ignore the site | Only `production` builds are indexable. | Build with `NEXT_PUBLIC_STAGE=production`. |
| Signed-out users still reach the API briefly | The authorizer caches decisions per token. | Lower `authorizer_cache_ttl_seconds` (0 to 3600). |

## Rolling back

See [deployment.md](deployment.md#rollback): re-run the frontend deploy or the Deploy workflow from the previous commit; DynamoDB point-in-time recovery restores to a new table.
