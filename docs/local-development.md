# Local development

## Setup

```bash
nvm use            # Node 22 (.nvmrc)
npm install
cp frontend/.env.example frontend/.env.local
npm run dev        # API :4000 + web :3000
```

`npm run dev` starts:

- **Local API** (`backend/src/local/server.ts`): converts HTTP requests into API Gateway v2
  events and invokes the *same* routers the Lambdas use. It runs with `STAGE=local`,
  in-memory storage (resets on restart), a local file store for pre-signed uploads
  (`backend/.local-data/`) and an e-mail outbox (`GET /__local/outbox`).
- **Next.js dev server** with `NEXT_PUBLIC_AUTH_MODE=local-dev`.

## What is simulated (and clearly isolated)

| Local | AWS | Guard |
| --- | --- | --- |
| `LocalDevAuthClient` — sign-up/verify/sign-in in the browser; code `123456` | Cognito | Only when `NEXT_PUBLIC_AUTH_MODE=local-dev`; build throws if stage isn't `local`/`test`; red banner on every page |
| Unsigned `local-dev.` tokens accepted by the API | JWT authorizers | Only when `AUTH_MODE=local-dev` **and** `STAGE` is `local`/`test`; Lambdas refuse to start if `AUTH_MODE` is set |
| `MemoryStore` | DynamoDB | Selected by `STAGE`; same contract tests as DynamoDB |
| `LocalFileStorage` (HMAC-signed URLs) | S3 pre-signed URLs | Local server only |
| `OutboxEmailSender` | SES | Local/test stages only |
| Seed data marked **SAMPLE** (rates, warehouse, products) | Admin configuration | `backend/src/local/seed.ts`, never imported by handlers |

## Personas

Visit `/dev-login/` to act as a seeded customer (Aiko — Japan, Rahul — UK) or as an admin
with any role (`SUPER_ADMIN`, `OPERATIONS`, `SHOPPING_AGENT`, `FINANCE`, `CONTENT_MANAGER`,
`SUPPORT`, `AUDITOR`) — useful for checking RBAC. You can also register a brand-new customer at
`/register/`.

## Using DynamoDB Local

```bash
docker run -p 8000:8000 amazon/dynamodb-local
DYNAMODB_ENDPOINT=http://localhost:8000 npm run test:integration
```

## Useful scripts

| Script | |
| --- | --- |
| `npm run dev:api` / `npm run dev:web` | Run one side only |
| `npm run build --workspace backend` | Bundle Lambdas into `backend/dist/<fn>/index.mjs` |
| `npm run build:e2e --workspace frontend` | Static export pointing at the local API on :4100 (E2E) |
