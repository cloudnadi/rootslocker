# Database — DynamoDB single-table design

One table per environment: `rootslocker-<env>-main` (on-demand, PITR, KMS). Every item has
`PK`, `SK` and optional `GSI1–3` keys; the internal `_type` attribute names the entity.
Every mutable entity carries `version` (optimistic locking) and ISO-8601 `createdAt/updatedAt`.
Money is stored as **integer minor units** plus currency code.

## Key design

Uniform for all top-level entities (`backend/src/data/repository.ts`):

| Key | Value | Purpose |
| --- | --- | --- |
| `PK` / `SK` | `<PREFIX>#<id>` / `META` | Get by id |
| `GSI1PK` / `GSI1SK` | `OWNER#<userId>` / `<TYPE>#<createdAt>#<id>` | A customer's records of a type, newest first |
| `GSI2PK` / `GSI2SK` | `<TYPE>#STATUS#<status>` / `<createdAt>#<id>` | Admin work queues (e.g. items awaiting inspection), date ranges |
| `GSI3PK` / `GSI3SK` | `TYPE#<TYPE>` / `<createdAt>#<id>` | Admin lists by type, date-range metrics |

Child collections live in the parent's partition: `PK=<PARENT>#<id>`, `SK=<CHILD>#<timestamp>#<id>`.

## Entities

| Entity | PK prefix / SK | Owner (GSI1) | Status (GSI2) | Notes |
| --- | --- | --- | --- | --- |
| UserProfile (User) | `USER#<sub>` / `META` | self | `USER#STATUS#ACTIVE|SUSPENDED` | `id` = Cognito `sub` |
| E-mail lookup | `EMAIL#<email>` / `LOOKUP` | — | — | unique e-mail, created in same transaction |
| CustomerNote | `USER#<id>` / `NOTE#<ts>#<id>` | — | — | internal only |
| Address | `ADDRESS#<id>` / `META` | ✓ | — | SHIPPING / BILLING / SAVED, default per type. One BILLING address per customer (the invoice address; edit only, never deleted); any number of SHIPPING addresses with one default |
| Locker | `LOCKER#ROOTS-001234` / `META` | ✓ | ✓ | human locker id is the key |
| Locker counter | `COUNTER#LOCKER` / `COUNTER` | — | — | atomic `ADD` for sequential IDs |
| LockerItem (Package) | `ITEM#<id>` / `META` | ✓ | ✓ | expected + received packages, photos (S3 keys), restrictions |
| ShoppingRequest (+ items) | `SR#<id>` / `META` | ✓ | ✓ | items embedded (document-oriented) |
| Quotation | `QUOTE#<id>` / `META` | ✓ | ✓ | lines, INR total, display currency, **locked** exchange rate |
| Order (+ items) | `ORDER#<id>` / `META` | ✓ | ✓ | `transactionType`, amount locked at approval; `offer` = the discount applied at checkout (amounts are net of it) |
| Payment | `PAYMENT#<id>` / `META` | ✓ | ✓ | provider, reference, refundedAmount — never card data |
| Refund | `REFUND#<id>` / `META` | ✓ | ✓ | |
| Shipment | `SHIPMENT#<id>` / `META` | ✓ | ✓ | consolidation → delivery |
| GiftOrder | `GIFT#<id>` / `META` | ✓ | ✓ | hamper, quantity, LOCAL/INTERNATIONAL, recipient address, gift message, hide-prices flag, carrier/tracking |
| ShipmentTrackingEvent | `SHIPMENT#<id>` / `EVENT#<ts>#<id>` | — | — | milestone mapping for timeline |
| IdentityVerification | `IDV#<id>` / `META` | ✓ | `ID_VERIFICATION#STATUS#PENDING\|VERIFIED\|REJECTED\|WITHDRAWN\|EXPIRED` | government-ID submission: document type, issuing country, name on document, **masked** number (last 4 only), expiry date (passport, licence), S3 keys of the files (deleted once decided or withdrawn). The daily job expires `VERIFIED` records past their date. The profile carries a summary (`identityVerification`), written in the same transaction |
| Notification | `NOTIF#<id>` / `META` | ✓ | — | in-app inbox |
| SupportTicket | `TICKET#<id>` / `META` | ✓ | ✓ | guest tickets have no owner |
| SupportMessage | `TICKET#<id>` / `MSG#<ts>#<id>` | — | — | `internal` notes hidden from customers |
| Product | `PRODUCT#<id>` / `META` | — | ✓ | slug lookup `PRODUCTSLUG#<slug>` |
| Category / Collection | `CATEGORY#<slug>` / `META` | — | — | `kind` = CATEGORY / COLLECTION |
| ContentPage | `CONTENT#<slug[.locale]>` / `META` | — | `PUBLISHED|DRAFT` | admin-editable pages |
| Offer | `OFFER#<id>` / `META` | — | `OFFER#STATUS#ACTIVE|PAUSED` | discount code or automatic offer, with usage counters (benefits module, see [benefits.md](benefits.md)) |
| Offer claim | `OFFER#<id>` / `CLAIM#<userId>#<slot>` | — | — | one per use by a customer; keeps per-customer limits under races |
| Offer code lookup | `OFFERCODE#<CODE>` / `LOOKUP` | — | — | unique codes, created in the same transaction as the offer |
| Credit account | `REWARDS#<userId>` / `ACCOUNT` | — | GSI3 `REWARDACCOUNTS` / `<userId>` | cached totals with a version |
| Credit lot | `REWARDS#<userId>` / `LOT#<lotId>` | — | GSI3 `CREDITEXPIRY` / `<expiresAt>#<userId>#<lotId>` (only while available with credit left) | one grant; expiry job and liability report read GSI3 |
| Credit ledger entry | `REWARDS#<userId>` / `LEDGER#<createdAt>#<id>` | — | GSI3 `CREDITLEDGER` / `<createdAt>#<id>` | immutable |
| Referral code | `REFERRAL#<userId>` / `PROFILE` and `REFCODE#<CODE>` / `LOOKUP` | — | — | the customer's own code; the lookup keeps codes unique |
| Referral | `REFERRAL#<referredUserId>` / `REFERRED` | GSI1 `REFERRER#<referrerId>` / `<createdAt>` | GSI3 `REFERRALS` / `<createdAt>#<userId>` | one per referred customer |
| Personal offer code | `OFFERCODE#<CODE>` / `LOOKUP` (`kind: PERSONAL`) | — | GSI3 `OFFERCODES#<offerId>` / `<createdAt>#<CODE>` | single-use code with its own status (AVAILABLE · RESERVED · REDEEMED) and version; taken in the checkout transaction |
| AuditLog | `AUDIT#<entityType>#<entityId>` / `<ts>#<id>` | subject user | — | GSI3 `TYPE#AUDIT` for global feed |
| Configuration | `CONFIG` / `CURRENT` and `VERSION#<n>` | — | — | versioned, immutable history |
| AdminUser | Cognito admin pool (groups = roles) | — | — | identities are not duplicated in DynamoDB |

## Access patterns

| # | Pattern | Query |
| --- | --- | --- |
| 1 | Get any entity by id | `GetItem PK=<PREFIX>#<id>, SK=META` |
| 2 | Customer profile / locker / dashboard | `GetItem USER#…`; GSI1 `OWNER#<sub>` with `begins_with(<TYPE>#)` |
| 3 | Customer's items, requests, quotations, payments, shipments, tickets, notifications | GSI1 `OWNER#<sub>`, prefix `<TYPE>#`, descending |
| 4 | Find customer by e-mail | `GetItem EMAIL#<email>` → `USER#` |
| 5 | Find customer by locker ID | `GetItem LOCKER#ROOTS-…` → `USER#` |
| 6 | Admin queue by status (new requests, awaiting inspection, pending payments…) | GSI2 `<TYPE>#STATUS#<s>` |
| 7 | Admin list all of a type (customers, shipments, audit) with date range | GSI3 `TYPE#<TYPE>` `BETWEEN from AND to` |
| 8 | Dashboard counts | `Select=COUNT` on GSI2/GSI3 |
| 9 | Shipment timeline | `Query PK=SHIPMENT#<id>, begins_with(EVENT#)` |
| 10 | Ticket thread | `Query PK=TICKET#<id>, begins_with(MSG#)` |
| 11 | Audit history of an entity / of a customer / global feed | `Query AUDIT#<type>#<id>` / GSI1 `OWNER#<sub>` prefix `AUDIT#` / GSI3 `TYPE#AUDIT` |
| 12 | Product by slug | `GetItem PRODUCTSLUG#<slug>` → `PRODUCT#` |
| 13 | Published products | GSI2 `PRODUCT#STATUS#PUBLISHED` |
| 14 | Next locker ID | `UpdateItem ADD value :1` on `COUNTER#LOCKER` |

## Consistency and integrity

- **Optimistic locking**: writes use `ConditionExpression version = :expected`; conflicts return
  HTTP 409. Admin forms send `expectedVersion`.
- **Uniqueness**: e-mail and product slug are enforced with `TransactWriteItems` + `attribute_not_exists`.
- **Scaling notes**: GSI3 partitions (`TYPE#…`) and status partitions concentrate writes per type;
  at high volume shard them by month (`TYPE#SHIPMENT#2026-09`). Free-text customer/catalog search
  moves to OpenSearch (fed by DynamoDB Streams) when needed.

The same `Store` contract is implemented by `MemoryStore` (local/tests) and `DynamoStore`;
`tests/integration/store-contract.test.ts` verifies both against DynamoDB Local.
