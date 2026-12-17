# Architecture

## Goals

- Serve customers **worldwide**. Countries, currencies, address formats, carriers and restrictions are data (`shared/src/countries.ts` + admin configuration), never code paths for one market. The site detects the visitor's country from the browser locale or asks — it never assumes one.

- Customers always know **where their item is, what they need to do, how much it costs and what happens next** — every workflow exposes *status + timeline + next action*.
- Strong separation between customer-facing services, operational workflows and administration.
- Start small (serverless, pay-per-use) and scale without replacing the core platform.

## System overview

```mermaid
flowchart LR
  subgraph Browser
    W[Public site] --- C[Customer app /account]
    A[Admin portal /admin]
  end
  W & C & A -->|HTTPS| CFW[CloudFront + WAF<br/>web distribution]
  CFW --> S3W[(S3 static site)]
  C -->|ID token| CFA[CloudFront + WAF<br/>api distribution]
  A -->|ID token + MFA| CFA
  W -->|anonymous| CFA
  CFA -->|x-origin-verify| APIGW[API Gateway HTTP API]
  APIGW -->|Lambda authorizer (customer pool)| LC[customer-api λ]
  APIGW -->|Lambda authorizer (admin pool)| LA[admin-api λ]
  APIGW --> LP[public-api λ]
  LC & LA & LP --> DDB[(DynamoDB single table)]
  LC & LA --> S3U[(S3 uploads · KMS)]
  LC & LA --> SES[SES e-mail]
  CUP[Cognito customer pool] -. post-confirmation .-> LPC[post-confirmation λ]
  EB[EventBridge daily] --> LJ[scheduled-jobs λ]
  LPC & LJ --> DDB
```

- **Two Cognito user pools**: customers (sign-up through the public API, which checks the e-mailed code and then
  creates the account; Cognito's own SignUp is off so it cannot reveal registered e-mails, BUG-012; staff can also
  register a customer from the admin API, which emails a temporary password the customer replaces at first sign-in;
  optional MFA) and
  admins (no self sign-up, **MFA required**, role groups). A customer token cannot satisfy the
  admin authorizer.
- **Three API Lambdas**, each with its own least-privilege IAM role and its own router. RBAC is
  enforced per route in `backend/src/api/admin-routes.ts`; ownership is enforced in every
  customer service call.
- **Static frontend** (Next.js `output: 'export'`): no web server to patch or scale. Authenticated
  pages are client-rendered and call the API with the Cognito ID token.

## Code structure

```
shared/src          domain types, statuses, state machines, RBAC, pricing engine, restrictions
backend/src
  api/              routers: public-, customer-, admin-routes (route → permission → service)
  auth/             token → AuthContext (customer | admin | anonymous); isolated local-dev auth
  services/         business logic (one file per bounded context) + audit + notifications
  data/             Store interface, DynamoStore, MemoryStore, repositories
  integrations/     S3 storage, SES e-mail, payment providers, carrier adapters
  handlers/         Lambda entry points
  local/            local API server + seed data (never deployed)
frontend/src
  app/(public)      marketing & SEO pages          app/(auth)  login/register/reset
  app/account       customer app                   app/admin   admin portal
  components/ui     accessible design system       i18n/       translation dictionaries
```

## Business transaction types

RootsLocker is not just a courier. Orders carry an explicit `transactionType`:

| Type | Meaning | Flow |
| --- | --- | --- |
| `PERSONAL_SHOPPING` | RootsLocker buys on the customer's behalf | Shopping request → quotation → approval → payment → purchase → received into locker |
| `CUSTOMER_PURCHASE` | Customer buys from an Indian retailer and ships to their locker | (Optional) expected-package registration → received into locker |
| `STORE_ORDER` | RootsLocker sells its own/curated products | Cart → restriction check → order → payment → fulfilled into locker |
| `INTERNATIONAL_SHIPPING` | RootsLocker ships eligible goods abroad | Consolidation request → shipping quotation → approval → payment → pack → label → track → deliver |
| `GIFT_HAMPER` | RootsLocker packs a curated hamper and delivers it to a recipient | **Within India:** priced at checkout (hamper + configured delivery fee) → payment → prepare → pack → dispatch → deliver. **Abroad:** eligibility check → shipping quotation → approval → payment → prepare → dispatch → deliver |

Locker goods can be consolidated into a single international shipment. Gift hampers are the
exception: they are packed and sent straight to the recipient (in India or abroad) with a
greeting card, sender name and an optional gift receipt (no prices in the parcel).

## Workflows (state machines)

Defined once in `shared/src/workflows.ts` and enforced server-side (`assertTransition`).

- **Locker item**: `EXPECTED → RECEIVED → INSPECTION_PENDING → STORED → CONSOLIDATION_REQUESTED → PACKED → READY_TO_SHIP → SHIPPED → ARCHIVED`
- **Shopping request**: `SUBMITTED → REVIEWING → PRICE_VERIFICATION → CUSTOMER_APPROVAL_REQUIRED → APPROVED → PURCHASE_IN_PROGRESS → PURCHASED → RECEIVED → COMPLETED` (+ `CANCELLED`)
- **Quotation**: `DRAFT → SENT → APPROVED | CHANGES_REQUESTED | SUPERSEDED | EXPIRED | CANCELLED`
- **Shipment**: `CONSOLIDATION_REQUESTED → PREPARING → QUOTATION_PENDING → PAYMENT_PENDING → PAID → PACKED → LABEL_CREATED → PICKED_UP → IN_TRANSIT → CUSTOMS → OUT_FOR_DELIVERY → DELIVERED` (+ `EXCEPTION`, `CANCELLED`)
- **Payment**: `PENDING → AUTHORIZED → PAID | FAILED → REFUNDED | PARTIALLY_REFUNDED`
- **Gift order**: `QUOTATION_PENDING → QUOTATION_SENT` (international only) `→ PENDING_PAYMENT → PAID → PREPARING → PACKED → DISPATCHED → IN_TRANSIT → OUT_FOR_DELIVERY → DELIVERED` (+ `CANCELLED`). Quotation/payment states are set only by those workflows, never by hand; dispatch requires carrier + tracking number.
- **Support ticket**: `OPEN → ASSIGNED → IN_PROGRESS → WAITING_FOR_CUSTOMER → RESOLVED → CLOSED`

Guard rails implemented in services:

- Customers are **never charged without explicit confirmation**: approval requires
  `confirm: true`, `acceptTerms: true` and the exact total/currency the customer saw.
- A shopping request cannot move to `PURCHASE_IN_PROGRESS` until its order is `PAID`.
- A shipment cannot be `PACKED` without packed weight/dimensions, or `LABEL_CREATED` without carrier + tracking number.
- Currency and exchange rate are **locked** on the quotation and copied to the order.
- Items are never treated as internationally shippable while `shippingEligibility = UNVERIFIED`.

## Pricing engine

`shared/src/pricing.ts` is a list of composable rules
(product → service fee → domestic shipping → handling → packaging → storage → international
shipping → other charges → taxes → discount). Fees come from admin configuration; the UI never
hard-codes prices. Shipping *estimates* use admin-maintained carrier rate cards and chargeable
weight (max of actual and volumetric); with no rate card the customer sees "quote on request".

## Extensibility seams

| Future capability | Seam |
| --- | --- |
| Razorpay / Stripe / PayPal / Japanese methods | `PaymentProvider` interface (`backend/src/integrations/payments.ts`) |
| DHL / FedEx / UPS / India Post APIs | `CarrierAdapter` interface + `CarrierRegistry` |
| WhatsApp / SMS | `NotificationChannelSender` (`services/notifications.ts`) |
| Japanese / Hindi / Malayalam | `frontend/src/i18n/<locale>.ts` + content `locale` field |
| OpenSearch catalog/customer search | Replace `searchCustomers` / `listPublicProducts` implementations |
| Multi-warehouse | `Locker.warehouseId`, `PlatformConfig.warehouse` → list |
| Mobile app | Same REST API + Cognito pools |

See [roadmap.md](roadmap.md).
