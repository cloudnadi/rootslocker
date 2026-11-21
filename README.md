# RootsLocker

**Your Personal Shopper & Shipping Partner in India.**

RootsLocker is an India-based personal shopping, sourcing, virtual-locker, consolidation and
international-shipping platform for Indians, NRIs and India-lovers. At launch it ships to Japan, the United States, the United Kingdom, Canada, Europe
(the 27 European Union countries), Australia and the UAE. No market is hard-coded: destinations,
currencies and restrictions are admin configuration.

> Find it in India → Send it to RootsLocker → We handle the rest.

Services: personal shopping, India locker & consolidation, international shipping, the RootsLocker
store, and **gift hampers** delivered to recipients within India or abroad.

This repository contains the complete platform: public website, customer dashboard, admin
portal, serverless API, infrastructure-as-code, CI/CD and tests.

| Directory | Contents |
| --- | --- |
| [`frontend/`](frontend) | Next.js 16 + TypeScript + Tailwind. Public site, customer app (`/account`), admin portal (`/admin`). Static export → S3 + CloudFront. |
| [`backend/`](backend) | TypeScript AWS Lambda handlers (public, customer, admin APIs; Cognito trigger; scheduled jobs), services, DynamoDB repositories, local dev server. |
| [`shared/`](shared) | Domain model shared by frontend and backend: statuses & state machines, RBAC, pricing/quotation engine, restriction rules, currencies, countries. |
| [`infrastructure/`](infrastructure) | Terraform: modules + `dev` / `staging` / `production` environments + account bootstrap. |
| [`tests/`](tests) | Integration tests (HTTP handlers + in-memory or DynamoDB Local), Playwright E2E, post-deploy smoke tests. |
| [`docs/`](docs) | Architecture, AWS, database, API, security, deployment, local development, admin guide, testing, roadmap. |

## Quick start (local, no AWS account needed)

```bash
nvm use                      # Node 22
npm install
cp frontend/.env.example frontend/.env.local
npm run dev                  # API on :4000 (in-memory, seeded) + web on :3000
```

Open <http://localhost:3000>. Local mode shows a red **LOCAL DEVELOPMENT MODE** banner: sign-in
is simulated (verification code `123456`) and `/dev-login/` lets you act as a seeded customer or
any admin role. See [docs/local-development.md](docs/local-development.md).

## Common commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Local API + web |
| `npm run lint` · `npm run typecheck` | Static checks (all workspaces) |
| `npm test` | Unit tests (shared + backend) |
| `npm run test:integration` | API + data-layer integration tests (`DYNAMODB_ENDPOINT=…` to use DynamoDB Local) |
| `npm run build:e2e -w frontend && npm run test:e2e` | Playwright end-to-end tests |
| `npm run build` | Lambda bundles (`backend/dist`) + static site (`frontend/out`) |

## Documentation

See the [documentation index](docs/README.md) for everything grouped by task; [CONTRIBUTING.md](CONTRIBUTING.md) covers branches and checks.

- [Architecture](docs/architecture.md) — system design, business transaction types, workflows
- [AWS architecture](docs/aws-architecture.md) — services, request flow, environments
- [Database](docs/database.md) — DynamoDB single-table design and access patterns
- [API](docs/api.md) — every endpoint with its authorizer and permission
- [Security](docs/security.md) — controls mapped to OWASP
- [Deployment](docs/deployment.md) — bootstrap, CI/CD, go-live checklist
- [Website](docs/website.md) — landing, Plans & Pricing, shipping calculator, rate data and how to validate it
- ["Can I ship this?" checker](docs/ship-check.md) — multi-country checker, shopping list, rules admin, seeding (`npm run ship-check:seed`), env vars, deployment ([rules to review](RULES_TO_REVIEW.md))
- [Payments](docs/payments.md) — Razorpay checkout, webhook, keys and the manual fallback
- [Local development](docs/local-development.md)
- [Configuration reference](docs/configuration.md) — every variable and secret
- [Environment lifecycle](docs/environments.md) — create, deploy, decommission
- [Troubleshooting](docs/troubleshooting.md)
- [Admin guide](docs/admin-guide.md) — roles and day-to-day operations
- [Testing](docs/testing.md)
- [Production checklist](docs/production-checklist.md) · [Go-live gaps](docs/go-live-gaps.md) — what must be true before launch
- [Terraform state](docs/terraform-state.md) — where state lives, repairing and restoring it
- [DNS](docs/dns.md) — public zones and ad-hoc records
- [Rate cards](docs/rate-cards.md) — loading and validating carrier rates
- [Repacking](docs/repacking.md) · [Guest shopping request](docs/guest-shopping-request.md) · [Brand](docs/brand.md)
- [Roadmap & extensibility](docs/roadmap.md) — phase status and how to add payment providers, carriers, WhatsApp, languages

## Status

MVP scope (public site, customer app, admin portal, core AWS stack) is implemented and tested.
Items that **must be configured before launch** — warehouse address, carrier rate cards,
exchange rates, legal page wording, SES production access, payment provider — are listed in
the [go-live checklist](docs/deployment.md#go-live-checklist). The MVP payment provider is
`MANUAL` (finance records verified payments); no card data is ever handled by the platform.
