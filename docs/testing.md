# Testing

| Layer | Location | Runs | What it proves |
| --- | --- | --- | --- |
| Unit — domain | `shared/src/__tests__` | `npm test` | Pricing engine, currency conversion, chargeable weight, storage fees, RBAC matrix, state machines, restriction rules |
| Unit — backend | `backend/src/__tests__` | `npm test` | Auth parsing & pool separation, log redaction, router, store semantics, origin verification, services (profile/locker, tenant isolation, shopping, quotations, refunds, shipment lifecycle, restrictions, reminders, config versioning), HTTP layer & RBAC matrix |
| Unit — frontend | `frontend/src/**/__tests__` | `npm test` | Cognito sign-in flows against a faked Cognito API (first staff sign-in: new password → authenticator enrolment → signed in) |
| Integration | `tests/integration` | `npm run test:integration` | Full critical path, gift hampers (local + international) and cross-customer authorization through the real Lambda handlers; `DYNAMODB_ENDPOINT` runs everything against DynamoDB Local; store contract for both stores |
| E2E | `tests/e2e` | `npm run build:e2e -w frontend && npm run test:e2e` | UI-driven critical path across customer and admin browsers (register → verify → onboarding → locker → shopping request → quotation → approval → payment → purchase → receive → consolidation → shipping quotation → payment → pack/label/track → delivered), public site on desktop and mobile, route guards, role-based navigation |
| Smoke | `tests/smoke/smoke.mjs` | after each deploy | Deployed site, headers, rewrites, API health, auth enforcement |

Cognito itself is exercised in deployed environments (smoke tests + manual sign-up); locally the
isolated local-dev auth implements the same `AuthClient` contract.
