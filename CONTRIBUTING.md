# Contributing to RootsLocker

## Setup

```bash
nvm use                      # Node 22 (.nvmrc)
npm install                  # npm workspaces: shared, backend, frontend, tests
cp frontend/.env.example frontend/.env.local
npm run dev                  # local API on :4000 (in-memory, seeded) + web on :3000
```

No AWS account is needed locally. See [docs/local-development.md](docs/local-development.md) for what is simulated and how.

## Branches and pull requests

- `develop` is the integration branch; open pull requests against it (any branch may merge into `develop`).
- Only `develop` may be merged into `main`, as a merge commit (never squash or rebase). See [docs/releases.md](docs/releases.md#branch-rules).
- `main` is the release branch. A push to `main` runs the [Deploy workflow](docs/deployment.md#6-cicd-github-actions) (staging only; production is deployed by hand with Actions → Deploy → Run workflow, target `production`; dev is not deployed by the pipeline), and only when the repository variable `DEPLOY_ENABLED=true`.
- CI runs on every pull request and on pushes to `main` and `develop`.
- Use a short-lived branch per change (for example `fix/…`, `docs/…`, `cleanup/…`). Keep each pull request to one purpose so it can be reviewed and reverted on its own.
- Never commit secrets or real credentials. CI runs gitleaks, `npm audit` (production dependencies) and a Trivy scan of the Terraform. Real keys live in Secrets Manager (see [docs/payments.md](docs/payments.md) and [docs/configuration.md](docs/configuration.md)).

## Checks to run before you push

| Command | What it checks |
| --- | --- |
| `npm run lint` | ESLint in backend and frontend |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm test` | Unit tests (shared, backend, frontend) |
| `npm run test:integration` | API and data-layer tests; set `DYNAMODB_ENDPOINT=http://localhost:8000` to run against DynamoDB Local |
| `npm run build:e2e -w frontend && npm run test:e2e` | Playwright end-to-end tests |
| `npm run build` | Lambda bundles and the static site (see the note below) |

CI runs lint, typecheck, unit tests, a security scan, the build, integration tests and E2E. See [docs/testing.md](docs/testing.md) for what each layer covers.

Notes:

- **The frontend build reads the API's product and legal-page lists** (`frontend/scripts/snapshot-catalog.mjs`, `snapshot-content.mjs`), so the API must be reachable. Locally, start `npm run dev:api` first, and build with `NEXT_PUBLIC_AUTH_MODE=local-dev` (or use `npm run build:e2e -w frontend`); otherwise Cognito mode needs the pool IDs.
- **Formatting is not enforced yet.** `npm run format:check` currently reports many files, so do not run `prettier --write .` inside an unrelated change; it would bury your diff. Match the surrounding style.
- Lint reports warnings from the React hooks rules. They are known and tracked; do not add new ones.

## Conventions

- **TypeScript everywhere.** Domain rules (statuses, pricing, RBAC, restrictions) live in `shared/` and are used by both sides; do not duplicate them in the frontend or backend.
- **Add tests with the change.** Backend logic gets a unit test in `backend/src/__tests__`; a bug fix gets a regression test.
- **Bug fixes** are written up in `docs/bugfixes/BUG-NNN.md` (cause, fix, rollout steps if any).
- **Infrastructure** changes go through `infrastructure/modules` and `infrastructure/stack`, never into a single environment only, so dev, staging and production stay alike. Run `terraform fmt` and `terraform validate`; CI also plans staging when infrastructure changes (dev is no longer planned by the pipeline).
- **Documentation:** keep [docs/README.md](docs/README.md) in step when you add or remove a document. Historical notes belong in `docs/archive/`.

## Working with environments

Creating, deploying and decommissioning environments is covered in [docs/environments.md](docs/environments.md). Do not point scripts at production without reading that page first.
