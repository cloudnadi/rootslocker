# Carrier Tariff & Pricing Engine — Architecture Audit

| | |
|---|---|
| **Status** | Audit and design only. No repository file, schema, API, data or production behaviour was changed. |
| **Audit date** | 2026-11-27 |
| **Intended location** | `docs/carrier-pricing/ARCHITECTURE_AUDIT.md` (directory created after the audit, at the owner's request; see §0.1) |
| **Scope** | `backend/src/{services,integrations,data,api}`, `shared/src/{rate-card,shipping-rates,shipping-estimates,pricing,couriers,countries,destinations,gst,config}.ts`, `docs/rate-cards.md`, `docs/rate-data/`, `scripts/*rate-card*`, root `rate-cards.json`, and the Compliance Engine ("Can I ship this?") |

---

## 0. Executive summary

**What exists.** RootsLocker has no single pricing engine today. It has **three overlapping shipping-price paths** plus a manual quotation path, and none of them has versioning, an approval workflow, effective-dated surcharges or a snapshot of its inputs:

| Path | Where it runs | Rate source | Used by |
|---|---|---|---|
| **A. Dataset calculator** `estimateShipment` | **In the browser** (and in `quote-requests.ts`) | `shared/src/data/rate-card.json` (745 KB, bundled into the static site) **plus** `config.carriers[].rateCard` from `/public/config` | `ShippingCalculator.tsx`, `PlansPricing.tsx`, quote-request e-mail text |
| **B. Legacy admin-card estimator** `estimateInternationalShipping` | Backend (and shared) | `PlatformConfig.carriers[].rateCard` **only**; it ignores path A's datasets | `/public/shipping-estimate`, `shipments.estimateSelection`, `requestConsolidation` (writes `Shipment.estimate`), `shipment-terms.ts`, `gifts.ts` ×2, `repack.ts` |
| **C. Quotation builder** `calculateQuotation` | Backend | Staff type `internationalShippingInr` by hand | `createQuotation`, `previewQuotation` |

**The eight findings that shape the design**

1. **Carrier costs are shipped to the browser and the public API (conflicts with requirement 13).** `getPublicConfig` returns every enabled carrier's full `rateCard` (`backend/src/services/config.ts`); the contract FedEx account card sits in `shared/src/data/rate-card.json`, which `shared/src/shipping-rates.ts` imports and the Next.js static export bundles; `/public/shipping-estimate` and `/me/shipping-estimate` return raw `amountInr` carrier cost; `Shipment.estimate.amountInr` stores carrier cost and `shipmentPrice()` shows it to the customer as `ESTIMATED` price **without** the handling fee.
2. **Two engines disagree.** Paths A and B read different data. With the shipped `DEFAULT_CONFIG` (`rateCard: []`) path B returns "quote on request" while path A shows a FedEx price for the same parcel. Production config could not be inspected in this audit, so the live divergence is unconfirmed.
3. **Price data cannot be admin-published.** The dataset path needs a code change and a front-end redeploy (`shipping-rates.ts` says validation is set "in a reviewed code change"). The admin path (`/admin/config` → `carriers`) is runtime, but it is a single unversioned document with no draft/approve/publish step and no effective dating.
4. **Provenance is weaker than the labels suggest.** 364 of the 448 India Post rows and 342 of the 360 DHL rows are `DERIVED` straight-line placeholders. India Post is `VALIDATED` and is therefore used in production. FedEx's `source.url` is empty and its notes say GST inclusion is "not stated".
5. **A hard deadline exists independent of this project.** The FedEx contract card is valid to **2026-12-31** (34 days from today). After that, production has no usable Express data: the DHL fallback is `UNVALIDATED` and hidden in production (`isDatasetUsable`).
6. **GST is handled three ways.** The calculator adds 18 % to the whole shipment total (`allInTotal`, "decided 24 Nov 2026"); the quotation builder takes manual `taxes`; the invoice engine (`computeInvoiceTax`) defaults to **zero-rated export** for non-Indian customers. A customer can be shown a GST line the invoice then zero-rates, or be double-taxed if a quote carries `TAX` lines on top of a tax-inclusive carrier rate (India Post's card is stated "GST included"). This needs the tax adviser; this audit does not give tax advice.
7. **Compliance is not carrier-aware.** Carrier rules exist only as `country: 'ALL'` per category (`shared/src/ship-check.ts`). "DHL refuses this, FedEx accepts it" cannot be expressed. Compliance rules are mutated in place (`updateRule`, hard `deleteRule`), so `ruleRefs[].version` cannot be dereferenced later. History survives only in the audit log.
8. **Country data is already layered but partly duplicated.** Identity (`countries.ts`, 44 destinations + IN), serviceability (`destinations.ts`, 28), compliance destinations (`ShipDestination` DB records, currently ignored by `countryOptions`), two EU lists (`EU_MEMBER_STATES` constant vs `shipMeta.euMembers` in the DB) and a root `rate-cards.json` that lists 33 countries. The requirement "all destinations each carrier serves" far exceeds the 28 served countries, so tariff coverage must be decoupled from RootsLocker serviceability.

**Recommendation in one paragraph.** Add one modular domain, `carrier-pricing`, following the existing **Customer Benefits** module pattern (`backend/src/benefits/` with a front-door `index.ts`, own repository, own admin service; pure shared helpers in `shared/src/benefits/`). Keep it **backend-only for cost data** so tariffs stop shipping to browsers. Reuse `chargeableWeightKg`, `zoneRateInr`/`RateStep`, `wholeRupees`/`shippingHandlingFee`, `gst.ts`, `EntityRepository`, `audit()`, `Clock`, `assertTransition`, RBAC, and the `ConfigRepository` immutable-version pattern. The pipeline is **Provider → Cost → Selling price → Tax → Immutable snapshot**; compliance is consulted through a port and never changes an amount. Migrate by shadow-running the new engine against the old one, and keep old exported functions as deprecated facades until cut-over.

### 0.1 About the output location

The audit was produced while `docs/carrier-pricing/` did not exist and the brief forbade creating it, so the report was first written outside the repository. The owner then asked for it to be copied here. **Proposal:** add `README.md` (operating guide for tariff approval) beside this file and update `docs/rate-cards.md` to point to it.

### 0.2 Audit limits

Not inspected: production DynamoDB (so the contents of live `PlatformConfig.carriers[].rateCard` are unknown), carrier tariff documents themselves, carrier developer-API availability. No tests were run. Carrier facts (zone counts, divisors, surcharge names, API availability) are **not asserted** here; they must come from tariff documents at import time.

---

## 1. Current architecture assessment

### 1.1 Layering and conventions

- **Monorepo** (`shared`, `backend`, `frontend`, `tests` workspaces). `shared` is pure TypeScript consumed by the Next.js static export (`transpilePackages`) and by the Lambdas.
- **Backend:** routers (`api/*-routes.ts`) → services (`services/*.ts`, one bounded context per file) → repositories (`data/*`) on a **single-table DynamoDB** model (`EntityRepository`: `PK=<PREFIX>#<id>`, `GSI1` owner, `GSI2` status, `GSI3` type/date). Dependencies are injected through `Deps` (`container.ts`, `services/context.ts`); every integration is an interface with a real and a local/fake implementation.
- **Cross-cutting:** optimistic locking (`version`), `audit(deps, actor, action, entity, prev, next)`, injectable `Clock`, state machines in `shared/src/workflows.ts` (`assertTransition`), RBAC in `shared/src/rbac.ts` enforced per route.
- **Module precedent:** `backend/src/benefits/{index,offers,admin,repository}.ts` + `shared/src/benefits/` + `docs/benefits.md`. Other code imports only the module's front door. The Compliance Engine instead lives as `services/ship-check*.ts` + `data/ship-check-repos.ts` + `shared/src/ship-check*.ts`.

### 1.2 Pricing today

**`shared/src/data/rate-card.json`** (`RateCardFile`: `services[]`, `rates[]`; one row per carrier × service × **destination** × weight step):

| Service | Kind | Validation | Destinations | Weights | Rows | Derived rows | Fuel |
|---|---|---|---|---|---|---|---|
| DHL Express Worldwide | `PUBLIC_BENCHMARK` | `UNVALIDATED` | 6 (AE AU CA GB JP US) | 0.5–30 kg | 360 | 342 | 0 % "set by RootsLocker", not the carrier's figure |
| FedEx International Priority | `VERIFIED_RATE` | `VALIDATED` 2026-11-11 | 28 | 0.5–30 kg | 1,680 | 0 | included; valid 2026-11-11 → 2026-12-31 |
| India Post International Parcel | `PUBLIC_BENCHMARK` | `VALIDATED` 2026-11-11 | 28 | 5–20 kg whole kg only | 448 | 364 | none; "GST included" per docs |
| UPS | **no data anywhere** except a default empty admin carrier | | | | | | |

**Engine behaviour (`shipping-estimates.ts`):** `estimateService` picks, per `ShippingServiceType` (`ECONOMY`/`EXPRESS`), the first matching verified dataset, else the cheapest admin carrier, else the first benchmark. It therefore returns **one** result per service type, not one per carrier/service. Output mixes cost and customer price (`carrierAmountInr`, `handlingFeeInr`, `fuelSurcharge`, `totalBeforeTaxesInr`) in one object. Amounts are rounded to whole rupees (`wholeRupees`). A missing weight step yields an `estimated_range` between neighbouring rows.

**Handling fee:** `PlatformConfig.shippingHandlingFeePct` (10 %) and `shippingHandlingFeeMinInr` (₹350), formula `max(carrier × pct, min)`. Both are publicly visible via `getPublicConfig`, so a shown "shipping" line plus the public percentage lets anyone back-compute carrier cost and margin.

**Quotation (`quotations.ts`, `pricing.ts`):** `calculateQuotation` is a composable list of `PricingRule`s producing `QuotationLine[]` (paise). International shipping enters as a hand-typed number. The result is persisted as `Quotation.lines` plus an FX snapshot; the **inputs are not persisted**.

**Reproducibility today:** Config versions are kept (`CONFIG#VERSION#n`, `ConfigRepository.save`). The dataset has no version except the git SHA of the deployed front end. There is no replay function.

### 1.3 Compliance Engine ("Can I ship this?")

**Data model** (`shared/src/ship-check.ts`, `data/ship-check-repos.ts`):

| Entity | Notes |
|---|---|
| `ShipRule` | `ruleType` (`export` IN / `import` destination or `EU` / `carrier` `ALL`) × `country` × `category`; `status` (`allowed`<`limited`<`needs_review`<`restricted`<`prohibited`), `verified`, `lastVerifiedDate`, `maxQuantity`, optimistic `version` |
| `ShipCategory` | HS prefixes (2/4/6 digits) |
| `ShipDestination`, `ShipNotice`, `ShipSource`, EU members | small keyed records |
| `ItemShipCheck` | summary stored on locker/shopping items, with optional staff `review` (`CONFIRMED`/`OVERRIDDEN`) |
| `ShoppingListItem` | full `ShipCheckResult`, `stale` flag |
| `ShipCheckLogEntry` | anonymous, 365-day TTL; HS classification cache 30-day TTL |

**Services:** `ship-check.ts` (classify → category → rules → strictest wins; `evaluateShipCheck` is pure), `ship-check-admin.ts` (rule CRUD, verify, to-verify and re-verify lists, import/export), `shopping-list.ts` (`markStale`, background re-check via SQS `ship-check-worker`).

**APIs:** public `/public/ship-check/{options,classify,check}`, customer `/me/ship-check/*`, `/me/shopping-list/*`, admin `/admin/ship-check/*` (permission `shipcheck:manage`) and per-item review routes.

**Decision lifecycle:** classify (AI or known-product match, cached) → category (customer override > classifier > HS prefix) → matching rules (export, import with EU fallback, carrier) → strictest effective status (unverified ⇒ `needs_review`; no import rule ⇒ `needs_review`; low confidence ⇒ `needs_review`) → saved on the item → staff review may override → rule edit calls `markStale` and re-queues checks. **Integration points with shipping today:** `requestConsolidation` and `estimateSelection` call the legacy `checkRestrictions` **and** the ship-check status; a ❌ requires `acknowledgeWarnings` but is never blocked. `createQuotation`/`sendQuotation`/`approveQuotation` perform **no** compliance check.

### 1.4 Strengths worth preserving

Pure, well-tested estimate core; paise integers everywhere; "never invent a price / no extrapolation" principle; whole-rupee display rounding; strict provenance fields (`source`, `checked_on`, `validation`); validation tooling (`validateRateCard`: gaps, duplicates, monotonic prices, grid); rate-limited public endpoints; optimistic locking and audit on every admin write; the benefits module as a proven module shape.

---

## 2. Inventory of existing reusable components

| Component | Location | Disposition |
|---|---|---|
| `chargeableWeightKg`, `volumetricWeightKg`, `WEIGHT_STEP_KG`, `validateShipmentInput` | `shipping-estimates.ts` | **Reuse as-is** (single weight implementation; also serves the UI's billing-arithmetic text) |
| `RateStep`, `RateCardZone`, `zoneRateInr` | `config.ts`, `shipping-estimates.ts` | **Reuse as the rate-table primitive.** A tariff zone is a `RateStep[]`; lookup is the existing function (no extrapolation, `fromKg` minimum) |
| `wholeRupees`, `shippingHandlingFee`, `HandlingFeeRule` | `shipping-estimates.ts` | **Reuse** as the `PCT_WITH_MIN` strategy so parity with today's numbers is exact |
| `RateCardService`/`RateCardRow`, `parseRateCsv`, `validateRateCard`, `missingWeights`, `mergeRateRows` | `rate-card.ts` | **Reuse** CSV parsing and validation for import staging; the flat per-destination file shape is retired as a storage format |
| `ShippingServiceType`, `TRANSIT_ESTIMATES`, `PARCEL_CONTENTS` | `site.ts` | **Reuse** |
| `COUNTRIES`, `getCountry`, `EU_MEMBER_STATES` | `countries.ts` | **Reuse as the one country master;** extend rows, do not add a second list |
| `SUPPORTED_DESTINATION_CODES`, `isAddressCountry` | `destinations.ts` | **Reuse as "served" gate**, separate from tariff coverage |
| `GstSettings`, `supplyType`, `computeInvoiceTax`, `TaxBasis`, `financialYear` | `gst.ts` | **Reuse** for tax treatment; add one pure helper (§5.8), no second tax engine |
| `Money`, `BASE_CURRENCY`, `convertFromInr`, `exchangeRates` snapshot | `currency.ts`, `config.ts` | **Reuse** |
| `calculateQuotation`, `QuotationLine`, `PricingRule` | `pricing.ts` | **Reuse unchanged** as the quote-line composer; the new engine feeds `internationalShippingInr` |
| `EntityRepository`, `ChildCollection`, `Store`, `stripKeys` | `data/repository.ts`, `store.ts` | **Reuse** |
| `ConfigRepository` immutable `VERSION#` copies | `repositories.ts` | **Reuse the pattern** for tariff versions |
| `audit()`/`buildAudit`, `AuditRepository` | `services/audit.ts` | **Reuse** |
| `Clock`, `systemClock` | `lib/clock.ts` | **Reuse** (effective dating, tests) |
| `assertTransition`, `*_TRANSITIONS` | `shared/src/workflows.ts` | **Extend** with a tariff-version workflow |
| `ROLE_PERMISSIONS`, `can()` route guard | `rbac.ts`, `admin-routes.ts` | **Extend** with tariff permissions |
| `CarrierAdapter`, `CarrierRegistry`, `PUBLIC_TRACKING_URLS` | `integrations/carriers.ts` | **Reuse unchanged** for tracking/labels; **not** extended for rates (§6.2) |
| `PlatformConfig.carriers[].{code,name,enabled}` | `config.ts` | **Reuse as the carrier master and kill-switch;** `rateCard`, `volumetricDivisor`, `serviceLevels` become deprecated for pricing |
| `FxProvider` pattern (10 s `AbortSignal.timeout`, interface + real + fake) | `integrations/fx.ts` | **Reuse as the template** for live rate providers |
| Secret loaders (`razorpayCredentialLoader`, `turnstileSecretLoader`) | `integrations/*` | **Reuse pattern** for carrier API credentials |
| `HsClassificationCache`/`ShipCheckCounters` (TTL items) | `ship-check-repos.ts` | **Reuse pattern** for a live-quote cache and circuit-breaker counters |
| `scheduled-jobs.ts` (EventBridge daily, isolated jobs) | `handlers/` | **Extend** with tariff-expiry and stale-fuel alerts |
| `Router`, `limitByIp`, `requireCaptcha`, `parse`/zod helpers | `lib/http.ts`, `services/abuse.ts`, `lib/validation.ts` | **Reuse** |
| `evaluateShipCheck`, `ItemShipCheck`, `effectiveStatus`, `isNotShippable` | `ship-check.ts` | **Reuse via a port** (§7); never imported by pricing code |
| `MemoryStore`, `__tests__/helpers.ts` | backend tests | **Reuse** |
| Benefits module shape | `backend/src/benefits/`, `docs/benefits.md` | **Reuse as the module template** |

---

## 3. Duplicated or conflicting logic

| # | Finding | Evidence | Impact | Resolution |
|---|---|---|---|---|
| **D1** | Two estimate engines on different data | `estimateShipment` (reads `RATE_DATASETS` + `carriers`) vs `estimateInternationalShipping` (`pricing.ts`, reads `carriers` only) | Calculator, consolidation estimate, quotation terms and gifts can disagree | One cost pipeline; both exported functions become deprecated facades |
| **D2** | Duplicate chargeable-weight code | `volumetricWeightGrams`/`chargeableWeightGrams` (`pricing.ts`, grams, fixed 500 g step) vs `volumetricWeightKg`/`chargeableWeightKg` (`shipping-estimates.ts`, per-carrier step) | Different rounding if the old pair is ever used | Keep the kg version; mark the grams pair deprecated |
| **D3** | Handling fee formula in three places | `shippingHandlingFee` (estimates), `shippingHandlingRule` (`pricing.ts`), `config.shippingHandlingFee*` surfaced in `getPublicConfig` | A change must be made consistently; fee % is public | One `PricingPolicy`; formulas become one strategy |
| **D4** | Service-type model collapses carrier services | `CARRIER_SERVICE_TYPE` maps a carrier to one type; `estimateService` returns one result per type; admin `serviceLevels[0]` only; FedEx IP/Economy share one table (docs) | Requirement 4 (multiple services per carrier) unsupported | Service is a first-class entity; offers are per service |
| **D5** | Country masters | `COUNTRIES` (45 incl. IN), `SUPPORTED_DESTINATIONS` (28), `ShipDestination` DB records (JP US CA GB AU AE EU; ignored by `countryOptions`/`assertDestination`), `EU_MEMBER_STATES` const **and** `shipMeta.euMembers` DB, `config.countryRestrictions`, per-dataset destination lists, root `rate-cards.json` (33 countries) | Drift risk; "no admin setting for it… so two lists can never disagree" is contradicted by the compliance copies; `DEFAULT_CONFIG` comment still says admins can change the list | Pricing adds **no** country list. Tariff coverage references `COUNTRIES` by ISO code. Retire `ShipDestination` and the DB EU list in a separate compliance ticket |
| **D6** | Three "carrier" concepts | `couriers` (inbound domestic, includes `INDIA_POST`), `carriers` (outbound international, includes `INDIA_POST`), `CarrierAdapter` | Code collision, confusing admin UI | Keep `couriers` untouched; pricing keys on `carriers[].code` only |
| **D7** | Two compliance systems | Legacy `checkRestrictions` + `countryRestrictions` + `restrictionFlags` vs ship-check engine; both called in `shipments.ts` | Two verdicts for one parcel | Out of scope to merge; pricing consumes neither directly (port) |
| **D8** | Carrier cost exposed publicly | `getPublicConfig` → `carriers[].rateCard`, `extraCharges`, `dutiesIncluded`; bundled `rate-card.json`; `/public/shipping-estimate` and `/me/shipping-estimate` return `amountInr` (cost); `Shipment.estimate.amountInr` | **Violates requirement 13** | Server-side quoting; customer DTO allow-list; remove cost from public config and bundle (§9) |
| **D9** | Customer "ESTIMATED" price is raw carrier cost | `requestConsolidation` stores `cheapest.amountInr`; `shipmentPrice()` returns it as `ESTIMATED` | Under-quotes by the handling fee and leaks cost | Store a quote reference and selling price instead |
| **D10** | GST computed three ways | `allInTotal` (18 % on carrier + handling + fees, "decided 24 Nov 2026"); `taxRule` (manual `taxes`); `computeInvoiceTax` (quoted `TAX` lines → proportional, else export zero-rated, else inclusive) | Calculator can show GST that invoice zero-rates; double-charge possible; India Post "GST included" vs FedEx "GST not stated" | One recorded `TaxTreatment` per quote consumed by invoicing (§5.8) |
| **D11** | Stale-data and expiry semantics differ | `isDatasetUsable`/`isCarrierUsable`: `validUntil` inclusive to end of day **UTC**; Benefits: days in **IST** | Off-by-hours at expiry boundaries | Adopt IST dates for tariff effective dating, matching Benefits |
| **D12** | Rate data exists in four shapes | `rate-card.json` (per destination), admin `RateCardZone[]` (per zone, in config), `docs/templates/*.csv`, root `rate-cards.json` | Four import paths and tools | One tariff version model; `rate-card.json` and CSVs become import formats only |
| **D13** | Root `rate-cards.json` is an orphan | Referenced only by `scripts/rate-card-to-json.mjs` output example and docs; DHL/FEDEX/UPS arrays are identical placeholder prices derived from a competitor's customer prices (`docs/rate-cards.md`) | Risk of being imported as real tariff | **Do not migrate.** Archive or delete after confirming nothing consumes it |
| **D14** | Fabricated-price tooling | `scripts/derive-placeholder-rates.ts` writes straight-line prices; `docs/rate-cards.md` says "never guess" | Conflicts with provenance model; derived rows are live for India Post | Retire; rows carry a `derived` flag and approval must acknowledge them |
| **D15** | Config as a tariff store | Rate cards live inside `PlatformConfig` (one DynamoDB item, schema allows 20 carriers × 50 zones × 300 steps) and every save writes a full `CONFIG#VERSION#n` copy | Approaches the 400 KB item limit; history duplicates all prices on every unrelated config edit | Move prices out of config |
| **D16** | Documentation contradicts itself | `docs/rate-cards.md`: FedEx "fuel surcharge included" and also "whether fuel surcharge and GST are included (the card does not say)" | Ambiguous fuel treatment | Tariff version carries explicit `fuelIncluded`/`taxIncluded` tri-state with `UNKNOWN` blocking publication |
| **D17** | Estimation vs quoting semantics mixed | `estimated_range`, `illustrative`, `quote_required` are UI concepts inside the cost function | Hard to reuse for binding quotes | Cost layer returns `OK / NOT_COVERED / UNAVAILABLE`; ranges stay a presentation option |

---

## 4. Proposed target repository structure

New files follow the Benefits module convention. **Placement principle:** cost data and cost logic are **backend-only**; `shared/` gets only customer-safe DTOs and types (shared is bundled into the browser, which is the root cause of D8).

```
shared/src/carrier-pricing/
  index.ts                 types + customer DTOs (front door)
  types.ts                 entity and admin DTO types
  customer.ts              customer-safe quote DTO (the only file public/account UI may import)
backend/src/carrier-pricing/
  index.ts                 front door
  repository.ts            repositories
  tariff-admin.ts          authoring, review, publish
  tariff-import.ts         staging import and diff
  zones.ts                 country → zone resolution, coverage
  cost.ts                  carrier cost calculation
  surcharges.ts            effective-dated surcharge evaluation
  pricing-policy.ts        RootsLocker markup and handling
  quote-pipeline.ts        cost → price → tax → snapshot
  quote-snapshot.ts        canonicalise, hash, replay, customer projection
backend/src/integrations/
  carrier-rates.ts         CarrierRateProvider, registry, PublishedTariffRateProvider
  carrier-rates/{dhl,fedex,ups,india-post}.ts   live providers (Phase 7)
backend/src/services/
  shipping-quotes.ts       use case behind the routes
  shipping-eligibility.ts  adapter: ship-check → eligibility port
backend/src/scripts/
  migrate-rate-card-to-tariffs.ts
backend/src/__tests__/carrier-pricing/*.test.ts      shared/src/__tests__/carrier-pricing.test.ts
frontend/src/app/admin/tariffs/…  frontend/src/app/admin/pricing-policies/…
docs/carrier-pricing/{ARCHITECTURE_AUDIT.md, README.md}
```

### 4.1 Justification for every new file

| File | Why it is needed | Why an existing file cannot do it |
|---|---|---|
| `shared/src/carrier-pricing/customer.ts` | The customer/public quote shape (selling price, transit, validity, disclaimers, `quoteId`). Browser code imports **only** this. Creates a type-level wall between customer and cost data. | `types.ts` (535 lines) is imported everywhere including admin-only shapes; `shipping-estimates.ts` `ServiceEstimate` already mixes `carrierAmountInr` with customer fields, which is the defect to remove. |
| `shared/src/carrier-pricing/types.ts` | Entities and admin DTOs: `TariffBook`, `TariffVersion`, zone map, `SurchargeRule`, `PricingPolicy`, `ShippingQuote`, `QuoteCostRecord`, `TaxTreatment`. | `rate-card.ts` models a flat per-destination file with no versions, status, zones, surcharges, policy or snapshots. Adding ~25 interfaces to `types.ts` would bloat it; the Benefits module keeps its types in its own folder. |
| `shared/src/carrier-pricing/index.ts` | Front door and one place to enforce the import boundary. | n/a (module convention). |
| `backend/src/carrier-pricing/index.ts` | Only entry point other code may import; hides repositories and internals. | `data/repositories.ts` is storage, not behaviour. |
| `repository.ts` | Repositories for the new entities (`TariffBookRepository`, `TariffVersionRepository`, rate-table child collection, `SurchargeRuleRepository`, `PricingPolicyRepository`, `ShippingQuoteRepository`, `QuoteCostRecordRepository`), exposed on `Repositories` as ship-check and benefits do. | `data/repositories.ts` already holds 20+ classes (345 lines); both precedent modules keep their repos beside the module. |
| `tariff-admin.ts` | Draft → review → approve → publish → retire workflow, four-eyes rule, overlap checks, audit. | `services/config.ts` is a single-document optimistic-lock editor with no draft/approve; `ship-check-admin.ts` manages a different aggregate and its rules are edited in place. |
| `tariff-import.ts` | Version-aware staging of CSV/JSON into a draft, zone-map import, version diff, derived-row flagging. | `shared/src/rate-card.ts` operates on the flat `RateCardFile`, is part of the browser bundle, and has no notion of a draft or a diff. It stays as the low-level parser/validator that this file calls. |
| `zones.ts` | Resolve `(version, country[, postcode]) → zone`, and compute coverage (served destinations × services). | Zones are "informational" in `RateDataset.rates[dest].zone`; the engine keys on destination, so a 28-destination tariff is expanded to 1,680 rows instead of ~17 zones. |
| `cost.ts` | Given a loaded version, parcel and attributes, produce an internal `CostBreakdown` (billing weights, zone, base, surcharges). Pure and deterministic. | `estimateService`/`priced()` interleave cost, handling fee, whole-rupee rounding, UI estimate types and dataset preference rules, and live in the browser bundle. |
| `surcharges.ts` | Evaluate effective-dated, conditional surcharges (fuel, remote area, oversize, battery/DG, peak…) in a defined order. | Surcharge today is one scalar `fuel_surcharge {pct, as_of}` per service plus free-text `extraCharges` strings that are never computed. |
| `pricing-policy.ts` | Resolve the most specific effective policy and compute markup + handling + rounding, producing a `SellingPrice`. Separates RootsLocker pricing from carrier cost. | `shippingHandlingFee` is one global pct+min read from config; no scoping, effective dating or approval. The function is **reused inside** this file. |
| `quote-pipeline.ts` | The single pipeline `provider → cost → price → tax → snapshot` used by every caller. | Five call sites currently each invoke an estimate function and post-process it (D1). |
| `quote-snapshot.ts` | Canonical JSON, input hash, engine version, replay, allow-list projection to the customer DTO. | Nothing similar exists; `Quotation.lines` stores outputs only. |
| `integrations/carrier-rates.ts` | `CarrierRateProvider` interface, registry, and `PublishedTariffRateProvider`. | `carriers.ts` is the label/tracking adapter, resolved through `config.carriers[].enabled`. Rating has different lifecycle (stateless, cacheable, may be offline), failure semantics and credentials. Putting it on `CarrierAdapter` would force every manual adapter to stub it. |
| `integrations/carrier-rates/*.ts` (Phase 7) | One isolated live adapter per carrier, own credentials and mapping. | A single file would couple four vendors' schemas and secrets and defeat isolation. |
| `services/shipping-quotes.ts` | Use case: load parcel/items/address, ask eligibility, run the pipeline, persist, audit, return the customer projection. Route target. | `shipments.ts`/`quotations.ts` are workflow services; they should consume a quote, not own pricing. Mirrors `services/checkout-preview.ts` → benefits. |
| `services/shipping-eligibility.ts` | Adapter implementing the pricing module's `EligibilityPort` by calling ship-check. | Must live in neither domain, otherwise one imports the other. |
| `backend/src/scripts/migrate-rate-card-to-tariffs.ts` | One-off, idempotent migration needing `Deps`/repositories. | Root `scripts/*.ts` only manipulate JSON files; repository-using scripts live in `backend/src/scripts/` with an npm alias. |
| `frontend/src/app/admin/tariffs/…`, `…/pricing-policies/…` | Admin screens for requirement 12. | `app/admin/config/page.tsx` is a generic config form (edits carriers as JSON); cannot represent review/approval. |
| `docs/carrier-pricing/README.md` | Operating guide for tariff approval/publication. | `docs/rate-cards.md` describes the retiring CSV/JSON process and should link to it. |
| `docs/carrier-pricing/` (directory) | Home for this audit and the guide; sub-folders are an existing docs convention. | n/a |

### 4.2 Existing files that change (no new file needed)

| File | Change |
|---|---|
| `shared/src/workflows.ts` | Add `TARIFF_VERSION_TRANSITIONS` (same style as `QUOTATION_TRANSITIONS`) |
| `shared/src/rbac.ts` | Add `tariffs:read`, `tariffs:write`, `tariffs:approve`, `pricing:policy`, `pricing:cost-view`; map roles (§8.3) |
| `shared/src/gst.ts` | Add one pure `shippingTaxTreatment(...)` helper (§5.8) beside `supplyType` |
| `shared/src/countries.ts` | Extend `COUNTRIES` rows when tariff coverage needs more ISO countries (single master) |
| `shared/src/config.ts` / `services/config.ts` | Add `carrierPricing.mode` flag; later stop returning `carriers[].rateCard` in `getPublicConfig` |
| `data/repositories.ts` | Spread the module repos into `Repositories` (as `createShipCheckRepos` does) |
| `container.ts`, `services/context.ts` | Add `deps.carrierRates` |
| `api/{public,customer,admin}-routes.ts` | New routes (§8) |
| `services/{shipments,shipment-terms,gifts,quotations,quote-requests}.ts`, `shared/src/repack.ts` | Switch from `estimate*` to the module's front door (Phase 4) |
| `handlers/scheduled-jobs.ts` | Tariff-expiry and stale-fuel alerts |
| `frontend/.../ShippingCalculator.tsx`, `PlansPricing.tsx`, `lib/public-config.ts` | Call the API instead of computing client-side |

---

## 5. Proposed tariff and pricing data model

All amounts are integer **paise**. Entities follow `EntityRepository` conventions (`BaseEntity`: `id`, `createdAt`, `updatedAt`, `version`). Types below are design sketches, not code to commit.

### 5.1 Overview

```mermaid
flowchart LR
  C[PlatformConfig.carriers<br/>code, name, enabled] --> B[TariffBook<br/>carrier + service]
  B --> V[TariffVersion<br/>immutable once approved]
  V --> Z[Zone map<br/>country → zone]
  V --> R[Rate tables<br/>zone → RateStep list]
  B --> S[SurchargeRule<br/>effective-dated]
  P[PricingPolicy<br/>markup, handling] --> Q
  V --> Q[ShippingQuote<br/>customer view]
  S --> Q
  Q --- K[QuoteCostRecord<br/>internal only]
```

### 5.2 `TariffBook` (one per carrier × service)

```ts
interface TariffBook extends BaseEntity {
  carrierCode: string;            // FK to PlatformConfig.carriers[].code (no second carrier master)
  serviceCode: string;            // e.g. "EXPRESS_WORLDWIDE", "INTL_PRIORITY", "INTL_ECONOMY", "PARCEL_AIR", "EMS"
  serviceName: string;            // internal; customer label is configured separately
  serviceType: ShippingServiceType; // reuse ECONOMY | EXPRESS
  originCountry: 'IN';            // origin kept explicit for future origins
  enabled: boolean;
  limits: { maxWeightKg?: number; maxSideCm?: number; maxPieces?: number };
  parcelKinds: Array<'DOCUMENT' | 'NON_DOCUMENT' | 'ENVELOPE'>;   // where the tariff distinguishes them
  publishedVersionId?: string;    // pointer, convenience only
  transit?: { min: number; max: number; unit: 'businessDays' | 'weeks' }; // default: TRANSIT_ESTIMATES[serviceType]
}
```

### 5.3 `TariffVersion` (immutable after approval)

```ts
type TariffVersionStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'PUBLISHED' | 'SUPERSEDED' | 'REJECTED' | 'RETIRED';

interface TariffVersion extends BaseEntity {
  bookId: string; versionNo: number;
  status: TariffVersionStatus;
  kind: 'CONTRACT' | 'PUBLISHED_TARIFF' | 'BENCHMARK';        // replaces VERIFIED_RATE / PUBLIC_BENCHMARK
  effectiveFrom: string;          // YYYY-MM-DD, IST, inclusive
  effectiveUntil?: string;        // YYYY-MM-DD, IST, inclusive
  currency: 'INR';                // live providers may return others; see §6
  basis: {
    fuelIncluded: 'YES' | 'NO' | 'UNKNOWN';
    taxIncluded: 'GST_INCLUDED' | 'GST_EXCLUDED' | 'UNKNOWN';
    dutiesIncluded: boolean;
  };
  volumetric: { divisor: number; stepKg: number; verified: boolean };
  source: { title: string; url?: string; documentKey?: string /* S3 */; publishedYear?: number };
  provenance: { derivedRowCount: number; derivedAcknowledgedBy?: string };
  contentHash: string;            // sha256 of canonical zones + tables; set at submit, re-checked at publish
  validation: { issues: RateCardIssue[]; checkedAt: string };  // reuses validateRateCard output
  authoredBy: string; reviewedBy?: string; approvedBy?: string; publishedBy?: string;
  approvedAt?: string; publishedAt?: string; supersededById?: string;
  importedFrom?: { kind: 'RATE_CARD_JSON' | 'ADMIN_CONFIG' | 'CSV' | 'MANUAL'; ref?: string };
}
```

- **Rules:** only `DRAFT` is editable. `UNKNOWN` in `basis` blocks `APPROVED`. The approver must differ from the author. At most one `PUBLISHED` version per book at any instant, with non-overlapping `[effectiveFrom, effectiveUntil]` (checked at publish). Nothing is hard-deleted; superseded/retired versions stay readable for replay.
- **Workflow** (`shared/src/workflows.ts`): `DRAFT → IN_REVIEW → APPROVED → PUBLISHED → SUPERSEDED | RETIRED`; `IN_REVIEW → REJECTED`; `REJECTED → DRAFT` (as a new revision).

### 5.4 Zone map and rate tables (children of a version)

```ts
// PK=TARIFFVER#<id>  SK=ZONEMAP
interface ZoneMap { entries: Record</*ISO2*/ string, { zone: string; remote?: boolean }>; notServed: string[] }

// PK=TARIFFVER#<id>  SK=RATES#<zone>   (one item per zone, well under 400 KB)
interface ZoneRateTable {
  zone: string; zoneLabel?: string;
  parcelKind?: 'DOCUMENT' | 'NON_DOCUMENT';
  steps: RateStep[];              // reuses config.ts RateStep: { upToKg, fromKg?, amountInr | ratePerKgInr }
  derived?: Array<{ fromKg: number; toKg: number }>;   // provenance flag for placeholder/derived rows
}
```

Why zone-keyed: a tariff is published per zone; today's destination-expanded form repeats each zone's table for every country. A ZoneMap lookup replaces per-country duplication and makes "all destinations a carrier serves" a data change, not a schema change. Postcode-level remote-area lists are modelled later as `SurchargeRule.when.postcodes` plus an optional `RemoteAreaList` child; they are not needed for the first release.

### 5.5 `SurchargeRule` (effective-dated, independent of tariff versions)

Fuel changes monthly while a rate card lives for a year, so surcharges are their own append-only, approved records.

```ts
interface SurchargeRule extends BaseEntity {
  carrierCode: string; serviceCode?: string;          // omitted = all services of the carrier
  code: 'FUEL' | 'REMOTE_AREA' | 'OVERSIZE' | 'OVERWEIGHT' | 'DANGEROUS_GOODS' | 'PEAK' | 'ELECTRONICS' | 'OTHER';
  label: string;                                      // internal
  basis: 'PCT_OF_BASE' | 'PCT_OF_RUNNING_TOTAL' | 'FLAT' | 'PER_KG' | 'PER_PIECE';
  value: number; minInr?: number; maxInr?: number;
  when?: { zones?: string[]; countries?: string[]; chargeableKgMin?: number; chargeableKgMax?: number;
           longestSideCmOver?: number; attributes?: ShipmentAttribute[] };
  sequence: number;                                   // application order (fuel often on base + earlier surcharges)
  effectiveFrom: string; effectiveUntil?: string;     // IST dates
  status: 'DRAFT' | 'APPROVED' | 'PUBLISHED' | 'RETIRED';
  source: { title: string; url?: string; checkedOn: string };
}
type ShipmentAttribute = 'BATTERY' | 'LIQUID' | 'FRAGILE' | 'DANGEROUS_GOODS' | 'ELECTRONICS'; // physical facts, not compliance verdicts
```

If the active tariff version has `fuelIncluded = YES`, `FUEL` rules for that book are skipped and the quote records `fuel: INCLUDED_IN_RATE`. A stale-fuel job replaces the ad-hoc 35-day warning in `scripts/validate-rate-card.ts`.

### 5.6 `PricingPolicy` (RootsLocker markup and handling)

```ts
interface PricingPolicy extends BaseEntity {
  scope: { carrierCode?: string; serviceCode?: string; zones?: string[]; countries?: string[]; chargeableKgMin?: number; chargeableKgMax?: number };
  priority: number;                                   // most specific scope wins; priority breaks ties (same idea as findRules country → EU)
  markup:   { kind: 'NONE' | 'PCT' | 'FLAT' | 'PCT_WITH_MIN'; pct?: number; flatInr?: number; minInr?: number; maxInr?: number };
  handling: { kind: 'NONE' | 'FLAT' | 'PCT_WITH_MIN'; pct?: number; flatInr?: number; minInr?: number };  // today's 10 % / ₹350
  base: 'CARRIER_BASE' | 'CARRIER_BASE_PLUS_SURCHARGES';
  presentation: 'FOLDED' | 'SEPARATE_HANDLING';       // decision needed, see §12 Q1
  rounding: { unit: 'RUPEE'; mode: 'HALF_UP' };       // matches wholeRupees
  effectiveFrom: string; effectiveUntil?: string;
  status: 'DRAFT' | 'APPROVED' | 'PUBLISHED' | 'RETIRED';
}
```

The first policy is **seeded from** `PlatformConfig.shippingHandlingFeePct/MinInr` so numbers match today's exactly.

### 5.7 `ShippingQuote` and `QuoteCostRecord` (snapshot, split by audience)

```ts
// Customer-visible (PK=SHIPQUOTE#<id>, GSI1 owner = userId when signed in)
interface ShippingQuote extends BaseEntity {
  quoteNumber: string; userId?: string;
  request: { destination: { country: string; postcode?: string }; parcels: Parcel[]; contents: ParcelContents; service: ShippingServiceType | 'COMPARE' };
  offers: Array<{ offerId: string; serviceLabel: string; serviceType: ShippingServiceType;
                  sellingPrice: Money; transit: { min: number; max: number; unit: string };
                  lines: Array<{ label: string; amount: number }>;      // selling-price lines only
                  tax: TaxTreatmentPublic; totalPayable: Money }>;
  validUntil: string; status: 'ACTIVE' | 'EXPIRED' | 'USED' | 'SUPERSEDED';
  eligibility: { status: 'ELIGIBLE' | 'LIMITED' | 'NEEDS_REVIEW' | 'BLOCKED'; evaluatedAt: string; decisionRef?: string };
  engineVersion: string; inputsHash: string;
}

// Internal only (same partition, SK=COST; never read by customer/public services)
interface QuoteCostRecord {
  quoteId: string;
  offers: Array<{
    offerId: string; provider: { kind: 'PUBLISHED_TARIFF' | 'LIVE_API'; ref: string /* versionId | api request id */; retrievedAt: string };
    tariff?: { bookId: string; versionId: string; contentHash: string; zone: string };
    billing: { actualKg: number; volumetricKg?: number; divisor: number; stepKg: number; chargeableKg: number };
    cost: { base: number; surcharges: Array<{ ruleId: string; ruleVersion: number; code: string; amount: number }>; total: number; fuel: 'APPLIED' | 'INCLUDED_IN_RATE' | 'NOT_ON_FILE' };
    policy: { policyId: string; policyVersion: number; markup: number; handling: number };
    fx?: { from: string; to: 'INR'; rate: number; source: string };  // live quotes in non-INR
    liveResponse?: { hash: string; normalised: unknown };              // stored as the source of truth for live offers
    margin: number;
  }>;
  taxDecision: TaxTreatment;
}
```

### 5.8 Tax treatment (no double charging)

- **Rule 1 — one tax event.** GST is calculated **once**, on RootsLocker's selling price, by the existing `gst.ts` logic. Carrier line items are never taxed separately.
- **Rule 2 — normalise cost basis.** If a tariff is `GST_INCLUDED`, `cost.ts` divides it out at the rate in `GstSettings` before margin so GST is not embedded in the cost and added again on the selling price. `UNKNOWN` blocks approval.
- **Rule 3 — record the decision.** Each quote stores `TaxTreatment { supply: 'EXPORT'|'INTRA_STATE'|'INTER_STATE', treatment: 'ZERO_RATED_EXPORT'|'TAXABLE', ratePct, gstSettingsVersion, basis: TaxBasis }`. A new `gst.ts` helper `shippingTaxTreatment({customer, gstSettings})` wraps `supplyType` plus `exportZeroRated`.
- **Rule 4 — invoicing consumes it.** `computeInvoiceTax` already prefers quoted `TAX` lines; the quote emits a single `TAX` line only when `treatment = TAXABLE`, so the existing `QUOTATION_TAX_LINES` path reproduces the quoted tax and cannot add more.
- **Open item:** the calculator's 18 % on every shipment total versus the default zero-rated export is a business/tax decision (§12 Q2). The design supports either, provided both screens read the same `TaxTreatment`.

### 5.9 Reproducibility guarantees

A quote is reproducible if and only if these are immutable and referenced by id: tariff version (+ `contentHash`), surcharge rule versions, pricing policy version, GST settings version, FX snapshot, `engineVersion` and canonical request. `replayQuote(quote)` recomputes from those and must equal the stored outputs; for `LIVE_API` offers the stored normalised response replaces recomputation of the **cost** and replay still re-verifies pricing, tax and rounding. Required invariants: no hard delete or in-place edit of any referenced record; `CONFIG#VERSION#n` and audit entries are retained; engine changes bump `engineVersion` and keep old rounding code addressable.

### 5.10 Storage notes

DynamoDB single table, no new infrastructure. Rate tables are chunked per zone to stay far below 400 KB. Published versions are immutable, so they can be cached in-process by `versionId + contentHash`. Source PDFs go to the existing KMS-protected uploads bucket (`FileStorage`). Alternative (S3 JSON per version) is viable but splits consistency from the publication pointer; not recommended at this scale.

---

## 6. Carrier adapter interface design

### 6.1 Principles

Providers return **cost only**: no markup, no handling, no customer tax, no compliance. They are stateless, injected through `Deps`, and have a real, a published-tariff and a fake implementation, following `FxProvider`, `PaymentProvider` and `HsClassifier`.

### 6.2 Why a separate interface from `CarrierAdapter`

`CarrierAdapter` (label creation, tracking) is looked up per shipment through `config.carriers[].enabled`. Rating is requested before any shipment exists, many times, and must tolerate an offline carrier. Separate interfaces keep secrets, retries and failure modes apart. `PlatformConfig.carriers[].enabled` stays as the single operational kill-switch for both.

### 6.3 Interface (design sketch)

```ts
// backend/src/integrations/carrier-rates.ts
export interface CarrierRateRequest {
  asOf: Date;                                           // from Clock; selects tariff versions
  origin: { country: 'IN'; pin?: string };
  destination: { country: string; postcode?: string; city?: string };
  parcels: Array<{ weightKg: number; dimensionsCm?: { lengthCm: number; widthCm: number; heightCm: number } }>;
  contents: ParcelContents;
  attributes: ShipmentAttribute[];                      // physical facts for surcharges
  declaredValue?: Money;
  services?: string[];                                  // optional filter
}

export interface CarrierCostOffer {
  carrierCode: string; serviceCode: string; serviceType: ShippingServiceType;
  transit?: { min: number; max: number; unit: 'businessDays' | 'weeks' };
  billing: { actualKg: number; volumetricKg?: number; divisor: number; stepKg: number; chargeableKg: number };
  cost: { currency: string; base: number; surcharges: Array<{ code: string; ruleRef?: string; amount: number }>; total: number };
  basis: { fuel: 'APPLIED' | 'INCLUDED_IN_RATE' | 'NOT_ON_FILE'; tax: 'GST_INCLUDED' | 'GST_EXCLUDED' | 'UNKNOWN' };
  source: { kind: 'PUBLISHED_TARIFF' | 'LIVE_API'; ref: string; retrievedAt: string; expiresAt?: string };
  raw?: { hash: string; normalised: unknown };
}

export type CarrierRateResult =
  | { status: 'OK'; offers: CarrierCostOffer[] }
  | { status: 'NOT_COVERED'; reason: 'DESTINATION' | 'WEIGHT' | 'SERVICE' | 'NO_ACTIVE_VERSION' }
  | { status: 'UNAVAILABLE'; reason: 'TIMEOUT' | 'AUTH' | 'RATE_LIMIT' | 'ERROR'; retryable: boolean };

export interface CarrierRateProvider {
  readonly carrierCode: string;
  readonly kind: 'PUBLISHED' | 'LIVE';
  supports(req: CarrierRateRequest): boolean;
  quote(req: CarrierRateRequest, ctx: { signal: AbortSignal }): Promise<CarrierRateResult>;
}

export class CarrierRateProviderRegistry {                // keyed by carrierCode, ordered per service by fallback policy
  forCarrier(code: string): CarrierRateProvider[];
}
```

### 6.4 Composition and failure policy

- **`PublishedTariffRateProvider`** (default, all carriers): resolves the version as of `req.asOf`, the zone, applies `cost.ts` + `surcharges.ts`.
- **Live providers** (Phase 7): per-service policy `PUBLISHED_ONLY | LIVE_THEN_PUBLISHED | PUBLISHED_WITH_LIVE_CHECK | LIVE_ONLY`, default `PUBLISHED_ONLY`. 10 s timeout (as `FrankfurterFxProvider`), canonical-request cache with short TTL (TTL item pattern from `HsClassificationCache`), circuit-breaker counters (pattern from `ShipCheckCounters`), credentials via a loader like `razorpayCredentialLoader`.
- **FX for live quotes:** a carrier-cost conversion rate is distinct from the customer display rate (which has `marginPct` baked in by `exchange-rates.ts`). Store the one used.
- **Divergence guard:** if a live offer differs from the published tariff by more than a configured percentage, flag the quote for staff review (mirrors the `maxDailyChangePct` hold used for FX).
- **Per-provider contract tests** use the same suite with recorded fixtures; no live network in CI.

---

## 7. Integration design with the Compliance Engine

### 7.1 Independence rules

1. Pricing never imports from `ship-check*`; compliance never imports from `carrier-pricing`.
2. **Compliance may change which services are offered, never an amount.**
3. **Pricing may use physical shipment attributes** (battery, liquid, fragile, dangerous goods from item data such as `restrictionFlags`) to trigger carrier surcharges. It must not use compliance *verdicts* or category ids for prices.
4. Each domain keeps its own decision record; the quote stores only a **reference** to the compliance decision.

### 7.2 Port

```ts
// owned by carrier-pricing
export interface EligibilityPort {
  evaluate(input: { itemIds?: string[]; destinationCountry: string; carrierCode?: string; serviceCode?: string; userId?: string }): Promise<EligibilityDecision>;
}
export interface EligibilityDecision {
  status: 'ELIGIBLE' | 'LIMITED' | 'NEEDS_REVIEW' | 'BLOCKED';
  blockedServices?: Array<{ carrierCode: string; serviceCode?: string; reason: string }>;
  reasons: string[]; evaluatedAt: string; decisionRef?: string;   // e.g. hash of ruleRefs + item review ids
}
```

`services/shipping-eligibility.ts` implements it with `effectiveStatus(item.shipCheck)` / `evaluateShipCheck` (mapping `allowed→ELIGIBLE`, `limited→LIMITED`, `needs_review→NEEDS_REVIEW`, `restricted|prohibited→BLOCKED`) and keeps the legacy `checkRestrictions` call until D7 is resolved.

### 7.3 Flow

```mermaid
sequenceDiagram
  participant API as shipping-quotes use case
  participant E as Eligibility adapter (ship-check)
  participant P as carrier-pricing pipeline
  participant S as Snapshot store
  API->>E: evaluate(items, destination)
  E-->>API: decision (+ blocked services)
  API->>P: price(parcel, destination, attributes, allowedServices)
  P-->>API: offers (cost → price → tax)
  API->>S: persist quote + cost record + eligibility ref
  API-->>Client: customer projection only
```

### 7.4 Lifecycle and gating

- **Gate mode** `PlatformConfig.carrierPricing.eligibilityGate = 'ADVISORY' | 'ENFORCED'`, default **ADVISORY** to preserve today's behaviour (warn + `acknowledgeWarnings`). ENFORCED refuses to issue offers for `BLOCKED` and routes `NEEDS_REVIEW` to staff.
- **Evaluate at issue and at approval.** Rules are read fresh each time, so `sendQuotation` and `approveQuotation` re-evaluate eligibility cheaply. A changed decision flags the quote (`eligibility.stale`); it does **not** re-price.
- **Carrier-aware rules (compliance-owned change, backward compatible):** allow `ShipRule.ruleType = 'carrier'` to carry optional `carrierCode`/`serviceCode`; existing `country: 'ALL'` rules remain global. This is how "FedEx accepts, DHL refuses" is expressed, and it is the only channel by which compliance affects pricing output (the offered set).
- **Compliance history gap:** `updateRule` bumps `version` in place and `deleteRule` hard-deletes, so a quote's `ruleRefs` cannot be dereferenced later. The pricing quote therefore stores `decisionRef` and the status summary, **not** a dependency on rule rows. Giving compliance immutable rule snapshots is a recommended separate change.
- **Master data:** both domains use `SUPPORTED_DESTINATION_CODES` for "served". The vestigial `ShipDestination` store and the DB EU list should be retired by the compliance owners; pricing must not copy either. Carrier zone maps for Europe are carrier-defined and unrelated to the "EU" rule group.

---

## 8. API endpoint recommendations

Follow the existing `Router` style (`r.get/post(...)`, `can('<permission>', …)` on admin routes, `limitByIp`/`requireCaptcha` on public routes). Customer/public responses are built **only** from `customer.ts` types.

### 8.1 Public and customer

| Method & path | Purpose | Notes |
|---|---|---|
| `POST /public/shipping-quotes` | Parcel + destination → offers with **selling prices only** | Replaces client-side `estimateShipment` and `/public/shipping-estimate`. `limitByIp`; captcha on repeated use. Response has no `carrierAmount`, `rateSource`, tariff or policy ids |
| `GET /public/shipping-quotes/from-prices` | "From" prices per featured destination for Plans & Pricing | Cacheable at CloudFront; selling prices only |
| `GET /public/shipping-quotes/{id}` | Re-open a quote by unguessable id | Customer projection |
| `POST /me/shipping-quotes` | Quote for selected locker items (weight/dims from items, eligibility included) | Replaces `/me/shipping-estimate`; response shape stays a superset for compatibility during transition |
| `GET /me/shipping-quotes/{id}` | Customer's own quote | Ownership via `getOwned` |
| `POST /me/consolidations` (existing) | Accept optional `shippingQuoteId` | Stores reference instead of raw `estimate.amountInr` |

### 8.2 Admin

| Method & path | Permission | Purpose |
|---|---|---|
| `GET /admin/tariffs/books`, `POST /admin/tariffs/books` | `tariffs:read` / `tariffs:write` | List and create carrier-service books |
| `GET /admin/tariffs/books/{id}/versions` | `tariffs:read` | Version history |
| `POST /admin/tariffs/books/{id}/versions` | `tariffs:write` | Create a draft (from nothing, from CSV/JSON upload, or cloned from a version) |
| `PUT /admin/tariffs/versions/{id}` | `tariffs:write` | Edit a **draft** (metadata, zone map, tables); optimistic `expectedVersion` |
| `POST /admin/tariffs/versions/{id}/import` | `tariffs:write` | Stage CSV/JSON into the draft; returns validation issues |
| `POST /admin/tariffs/versions/{id}/validate` | `tariffs:write` | Re-run validation, coverage and overlap checks |
| `POST /admin/tariffs/versions/{id}/submit` | `tariffs:write` | `DRAFT → IN_REVIEW` (computes `contentHash`) |
| `POST /admin/tariffs/versions/{id}/approve`, `/reject` | `tariffs:approve` | Approver ≠ author |
| `POST /admin/tariffs/versions/{id}/publish` | `tariffs:approve` | Schedules/activates by `effectiveFrom`; checks no overlap |
| `POST /admin/tariffs/versions/{id}/retire` | `tariffs:approve` | |
| `GET /admin/tariffs/versions/{id}/diff?against={id}` | `tariffs:read` | Price/zone diff between versions |
| `GET /admin/tariffs/coverage` | `tariffs:read` | Carrier × served destination × weight matrix, gaps, expiry warnings (replaces `rates:validate`) |
| `GET/POST/PUT /admin/surcharges…` + approve/publish | `tariffs:read`/`write`/`approve` | Effective-dated surcharge rules |
| `GET/POST/PUT /admin/pricing-policies…` + approve/publish | `pricing:policy` | Markup/handling policies |
| `POST /admin/shipping-quotes/simulate` | `pricing:cost-view` | Staff simulation **including** cost and margin; never exposed to customers |
| `GET /admin/shipping-quotes/{id}` | `pricing:cost-view` | Customer view + `QuoteCostRecord` |
| `POST /admin/shipping-quotes/{id}/replay` | `pricing:cost-view` | Reproduce a quote from its recorded inputs and report differences |
| `POST /admin/quotations` (existing) | `quotations:write` | Accept `pricing.shippingQuoteId`; server derives `internationalShippingInr`; manual override requires a recorded reason |

### 8.3 Permissions

Add `tariffs:read|write|approve`, `pricing:policy`, `pricing:cost-view` to `PERMISSIONS`. Suggested mapping: `SUPER_ADMIN` all; `OPERATIONS` `tariffs:read|write`; `FINANCE` `tariffs:read|approve`, `pricing:policy`, `pricing:cost-view`. Author and approver are separate people by rule, not by role alone. `config:read` roles must **not** gain cost visibility implicitly.

### 8.4 Compatibility rules

Existing routes keep working during transition; `/public/config` stops returning `carriers[].rateCard` only after front-end cut-over (§9, Phase 4). Errors use the existing `AppError` codes; a stale quote returns `409 QUOTE_CHANGED`, consistent with `QUOTATION_CHANGED`.

---

## 9. Data migration and backward-compatibility strategy

### 9.1 Principles

Additive first, shadow before cut-over, nothing rewritten, every step reversible by re-pointing a publication pointer or flipping `carrierPricing.mode` (`LEGACY | SHADOW | NEW`).

### 9.2 Data migration

| Source | Action |
|---|---|
| `shared/src/data/rate-card.json` (3 services) | `migrate-rate-card-to-tariffs.ts` creates books and versions. Destination-expanded rows are folded back to zones using each service's `zones`; **provenance preserved**: `derived` ranges flagged, `validation.by/on` copied as legacy approval metadata (not a fabricated four-eyes approval), `importedFrom = RATE_CARD_JSON`. DHL stays `BENCHMARK`/unpublished (non-production visibility as today). India Post's derived kilos are flagged for explicit re-acknowledgement |
| `PlatformConfig.carriers[].rateCard` | **Export production config first** (not visible to this audit). Non-empty cards become `ADMIN_CONFIG` versions in `DRAFT` for review; empty cards produce nothing |
| Root `rate-cards.json`, `docs/templates/rate-card-launch.csv` | **Not migrated.** Placeholder prices derived from a competitor's customer prices; archive |
| `fuel_surcharge` scalars | Become the first `SurchargeRule` per service (DHL 0 % is flagged "RootsLocker-set, not carrier figure") |
| `shippingHandlingFeePct/MinInr` | Seed policy v1 (global scope), `presentation` initially mirrors today's display |
| `GstSettings` | Unchanged; referenced by id/version in the tax decision |
| Existing `Quotation`, `Order`, `Invoice`, `Shipment.estimate` | **Untouched.** New optional fields only (`Quotation.shippingQuoteId?`, `Shipment.estimate.quoteId?`). Pre-engine quotes are marked `legacy` and are not replayable |

### 9.3 Compatibility

- Keep exporting `estimateShipment`, `estimateInternationalShipping`, `allInTotal`, `shippingHandlingFee`, `RATE_DATASETS` as `@deprecated` wrappers until Phase 8. `shared/src/rate-card.ts` stays (scripts import it by path) and keeps `parseRateCsv`/`validateRateCard`.
- **Shadow mode:** every call site runs the new pipeline beside the old one and logs differences (rounding, weight, fuel, handling) without affecting responses. Cut-over requires zero unexplained differences across the full golden grid.
- **Single writer:** once policy v1 is published, `updateConfig` must reject or mirror changes to `shippingHandlingFee*` so two sources cannot diverge.
- **Public config:** remove `carriers[].rateCard`, `extraCharges`, `dutiesIncluded`, `validUntil`, `volumetricDivisor` from `getPublicConfig`, and stop importing `rate-card.json` from `shipping-rates.ts`, **only after** the calculator and Plans & Pricing call the API. Add a bundle check (§10).
- **Customer-visible change risk:** if `FOLDED` presentation is chosen (§12 Q1), the quote's line structure changes from today's. Gate it behind the mode flag and an explicit owner decision.

### 9.4 Rollback

Pointer flips only: `carrierPricing.mode = LEGACY`; re-publish the previous version (previous versions are immutable and remain). The migration script is idempotent and keyed by `importedFrom.ref`, so it can be re-run.

### 9.5 Time-critical action independent of the engine

The FedEx card expires **2026-12-31**. Load the 2027 card through the **existing** process (`npm run rates:import` and a deploy) before then; do not wait for the engine. Also decide whether `VALIDATED` India Post prices that are mostly derived should stay live (§12 Q4).

---

## 10. Testing strategy

Conventions: Vitest, pure unit tests in `shared/src/__tests__`, backend tests on `MemoryStore` with `__tests__/helpers.ts`, injectable `Clock`, existing e2e/integration/launch workspaces under `tests/`.

| Layer | What to test |
|---|---|
| **Parity (golden)** | Port the cases in `shipping-estimates.test.ts` and `pricing.test.ts`; generate a golden grid of every current `(carrier, service, destination, weight)` ≈ 2,500 combinations; assert new cost + handling + fuel + rounding equals the legacy output exactly |
| **Cost / weights** | Volumetric vs actual, step rounding, float noise (the `2.0000000001` guard), no extrapolation, `fromKg` minimum, per-kg tiers, multi-parcel |
| **Properties** | Price non-decreasing with weight; chargeable ≥ actual; integers only; markup never negative; identical input ⇒ identical output |
| **Tariff data** | Reuse `validateRateCard` cases; zone-map completeness (every served destination has a zone or an explicit `notServed`); derived-row acknowledgement; `UNKNOWN` basis blocks approval; overlap detection |
| **Effective dating** | Boundary tests with a fake `Clock`: first/last day inclusive in IST, future-dated publish, gap between versions ⇒ `NO_ACTIVE_VERSION`, supersession at midnight IST |
| **Workflow & audit** | Author ≠ approver; draft-only edits; approved version immutable (content hash re-check); hard delete forbidden; every transition writes an `audit()` entry |
| **Reproducibility** | Create quote → publish new version, change fuel, policy, FX, GST settings → `replayQuote` returns identical numbers; stored snapshot fixtures |
| **Tax / no double charge** | Matrix supply type × tariff `taxIncluded` × `exportZeroRated`; assert quote tax equals `computeInvoiceTax` on the resulting lines; invoice from a quote never adds tax beyond the quote |
| **Cost-leak contract** | JSON allow-list for every public/customer quote route; deny-list scan for `carrierAmount`, `cost`, `margin`, `markup`, `policy`, `tariff`, `vendor`, `rateSource`, version ids; a build-output test asserting the static site contains no tariff table or account name; `getPublicConfig` snapshot test |
| **Provider contract** | One shared suite per `CarrierRateProvider`: OK / NOT_COVERED / UNAVAILABLE, timeout, 429, malformed response, fallback policy, circuit breaker; recorded fixtures only, no live network in CI |
| **Compliance independence** | Property test: pricing amounts are invariant to eligibility output; eligibility output invariant to prices; lint rule (`no-restricted-imports`) forbidding `carrier-pricing` ↔ `ship-check*` imports; port tested with fakes for each `ShipStatus` mapping and gate mode |
| **Migration** | Run the migration on fixtures; folded zone tables expand back to the original rows; re-run is a no-op; derived flags preserved; root `rate-cards.json` is never read |
| **API** | Route-level tests for permissions (`can`), rate limiting, captcha, optimistic-lock conflicts, `409 QUOTE_CHANGED` |
| **E2E** | Playwright: calculator and Plans & Pricing against the API; admin draft → approve → publish → customer sees new price; expiry fallback to "quote required" |
| **Operational** | Scheduled-job tests for expiring tariffs and stale fuel; performance test that quoting is cache-friendly (immutable version cache) |

---

## 11. Phased implementation plan

Each phase ships independently and is reversible. Sizes are rough (S ≈ days, M ≈ 1–2 weeks, L ≈ 3+ weeks).

| Phase | Scope | Exit criteria | Size |
|---|---|---|---|
| **0. Decisions and hygiene (no behaviour change)** | Resolve §12 Q1–Q5; load the 2027 FedEx card via the existing process; export production `config.carriers`; archive root `rate-cards.json`; create `docs/carrier-pricing/`; add a leak inventory test that documents current exposures as known failures | Decisions recorded; FedEx 2027 data live before 2026-12-31 | S |
| **1. Domain skeleton and pure core** | `shared/src/carrier-pricing/*`, `cost.ts`, `surcharges.ts`, `pricing-policy.ts`, `quote-snapshot.ts`; `shippingTaxTreatment` in `gst.ts`; golden-grid parity tests; mark duplicates `@deprecated` | 100 % parity on the golden grid; no route or runtime change | M |
| **2. Tariff store and admin workflow** | Repositories, workflow transitions, RBAC permissions, `tariff-admin.ts`, `tariff-import.ts`, `zones.ts`; admin routes; audit; migration script run in non-production | A staging tariff can be drafted, imported, reviewed, approved, published, retired; migration imports the three services with provenance | L |
| **3. Quote service in shadow mode** | `carrier-rates.ts` + `PublishedTariffRateProvider`, `quote-pipeline.ts`, `services/shipping-quotes.ts`, snapshots, replay endpoint; `mode = SHADOW` logs diffs at all five legacy call sites | Zero unexplained diffs over an agreed period; replay works on stored quotes | M |
| **4. Cut-over and leak closure** | Switch backend consumers (`shipments`, `shipment-terms`, `gifts`, `quote-requests`, `quotations`, `repack`) to the front door; new public/customer endpoints; calculator and Plans & Pricing call the API; remove `rateCard` from public config; drop `rate-card.json` from the bundle; policy v1 live; `Shipment.estimate` stores quote reference | Cost-leak contract and bundle tests green; `mode = NEW` in staging then production | L |
| **5. Admin experience** | Tariff list/diff/approval screens, surcharge and policy screens, coverage matrix, expiry and stale-fuel alerts | Finance/ops can publish a new tariff without a code deploy | M |
| **6. Compliance integration** | `EligibilityPort` + adapter; `ADVISORY` gate; quote stores decision reference; re-evaluate at send/approve; (compliance-owned) optional carrier/service scope on carrier rules | Independence tests green; no change to customer-visible compliance behaviour in `ADVISORY` | M |
| **7. Live carrier providers** | One provider at a time (confirm each carrier's API availability and terms first); caching, circuit breaker, divergence guard, FX snapshot; default stays `PUBLISHED_ONLY` per service | Per-provider contract tests; shadow comparison live vs published; opt-in per service | L per carrier |
| **8. Coverage expansion and decommission** | Add ISO countries to `COUNTRIES` as needed; per-destination serviceability decisions; remove deprecated functions, `derive-placeholder-rates.ts`, config rate-card fields; update `docs/rate-cards.md` | Legacy code removed; docs current | M |

**Critical path:** 0 → 1 → 2 → 3 → 4. Phases 5 and 6 can overlap 4. Phase 7 is optional and carrier-by-carrier.

### Risk register (top items)

| Risk | Mitigation |
|---|---|
| Customer-visible price or line-structure change at cut-over | Shadow mode, parity grid, `mode` flag, owner sign-off on §12 Q1 |
| Wrong tax treatment | Tax adviser decision before Phase 4; single recorded `TaxTreatment`; tests tie quote tax to invoice tax |
| Derived/placeholder prices reach customers | `derived` provenance, explicit acknowledgement, production visibility rule |
| Live API outage or price drift | Published fallback, circuit breaker, divergence guard, stored normalised response |
| Compliance data churn invalidates references | Pricing stores decision summaries, not rule dependencies; separate ticket for immutable rule snapshots |
| Expiry gap on 2026-12-31 | Phase 0 action; expiry alert job in Phase 5 |

---

## 12. Decisions needed from the owner

| # | Question | Why it matters |
|---|---|---|
| **Q1** | Should customers see one folded "International shipping" price, or the current carrier line plus a separate handling line? | The public handling % and a separate line let anyone derive carrier cost and margin, which conflicts with requirement 13 |
| **Q2** | GST on international shipping: charge 18 % (calculator today) or zero-rate as an export (`exportZeroRated`, invoice default)? | Calculator and invoice currently disagree; design supports either via one `TaxTreatment` |
| **Q3** | Compliance gate: keep `ADVISORY` (warn and acknowledge) or move to `ENFORCED` for ❌ items? | Changes customer flow and support load |
| **Q4** | Should `VALIDATED` tariffs with derived rows (India Post: 364/448) remain customer-visible in production? | Provenance versus availability |
| **Q5** | Who approves tariffs and policies, and is four-eyes mandatory? | Role mapping in §8.3 |
| **Q6** | Does a live API price override a published tariff, or only validate it? | Defines provider fallback defaults |
| **Q7** | Which destinations beyond the 28 do you want to **serve**, as opposed to merely have tariffs for? | Tariff coverage must not silently widen serviceability or skip compliance review |
| **Q8** | Keep `estimated_range` for public estimates, or return "quote required" when a step is missing? | Affects UI semantics and parity |
| **Q9** | Adopt IST day boundaries for all tariff dates (as Benefits does)? | Resolves D11 |
| **Q10** | Multi-parcel shipments and document/non-document tariffs: in scope for the first release? | Affects zone-table shape and the provider request |

---

## Appendix A. Key code references

| Topic | File : symbol |
|---|---|
| Browser-side estimate | `shared/src/shipping-estimates.ts` `estimateShipment`, `estimateService`, `priced`, `fromPrice`, `allInTotal`, `feeGstInr` |
| Legacy estimate | `shared/src/pricing.ts` `estimateInternationalShipping`, `chargeableWeightGrams`, `shippingHandlingRule` |
| Dataset loading and usability | `shared/src/shipping-rates.ts` `RATE_DATASETS`, `isDatasetUsable`; `shared/src/rate-card.ts` `datasetsFromRateCard` |
| Admin carrier model | `shared/src/config.ts` `CarrierConfig`, `RateCardZone`, `RateStep`, `PlatformConfig.shippingHandlingFee*` |
| Public exposure | `backend/src/services/config.ts` `getPublicConfig`; `backend/src/api/public-routes.ts` `/public/shipping-estimate`; `backend/src/services/shipments.ts` `estimateSelection`, `requestConsolidation`, `shipmentPrice` |
| Quotation | `backend/src/services/quotations.ts` `pricingInputSchema`, `createQuotation`, `approveQuotation`; `backend/src/services/shipment-terms.ts` |
| GST | `shared/src/gst.ts` `computeInvoiceTax`, `supplyType`, `DEFAULT_GST`; `backend/src/services/invoices.ts` |
| Versioned config pattern | `backend/src/data/repositories.ts` `ConfigRepository.save` (`CONFIG#VERSION#n`) |
| Compliance | `shared/src/ship-check.ts` `evaluateShipCheck`, `findRules`; `backend/src/services/ship-check.ts`, `ship-check-admin.ts`, `shopping-list.ts`; `backend/src/data/ship-check-repos.ts`; `backend/src/api/admin-routes.ts` `/admin/ship-check/*` |
| Module precedent | `backend/src/benefits/index.ts`, `docs/benefits.md` |
| Tooling | `scripts/import-rate-card.ts`, `validate-rate-card.ts`, `derive-placeholder-rates.ts`, `rate-card-to-json.mjs`; npm `rates:*` |
