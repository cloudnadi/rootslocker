# Audit map (discovery only)

> **Historical snapshot (2026-10-30).** Kept for reference; file paths and line numbers have drifted. For current documentation see the [index](README.md).

> **Update 2026-10-30, after the discovery pass.** The map below describes the repo *before* these first changes
> (so the quoted strings and line numbers are the old ones): brand text is now "RootsLocker" everywhere except
> the registered company name `ROOTSLOCKER GLOBAL PRIVATE LIMITED` and infrastructure names; "Contact us" links
> always go to `/contact/` (`NEXT_PUBLIC_CONTACT_EMAIL` removed); the calculator's destinations now come from
> the one shared list `shared/src/destinations.ts` (no admin setting), which groups the European countries under "Europe"
> (`EU_MEMBER_STATES` in `shared/src/countries.ts`); admin screens show country names instead of 2-letter codes.
> Dev check: `GET /public/content/faq` and `/home-banner` return 404 on dev, so the FAQ comes from the code dictionary.

Prepared 2026-10-30 on branch `develop` (HEAD `4cfbed0`). No application code was changed. Line numbers
are from that commit and will drift. Everything under "Responsible files" is relative to the repo root.

## 1. Architecture in brief

- **Monorepo (npm workspaces):** `shared` (domain model, pricing, rates, ship-check rules), `backend`
  (TypeScript Lambda handlers + local dev server), `frontend` (Next.js 16, React 19, Tailwind 3), `tests`
  (integration + Playwright E2E + smoke). Node 22 (`.nvmrc` = v22.22.0).
- **Rendering:** Next.js App Router with `output: 'export'` and `trailingSlash: true`
  (`frontend/next.config.mjs`). The whole site is a **static export** (S3 + CloudFront). There is no Node
  server, no SSR, no middleware.
  - Public pages are route group `frontend/src/app/(public)/**`. Its `layout.tsx` wraps pages in
    `SiteHeader` + `<main id="main">` + `SiteFooter`. Most are server components that render at build time;
    interactive parts are client components.
  - Auth pages are route group `(auth)` (`/login`, `/register`, `/forgot-password`, `/dev-login`).
  - `/account/**` and `/admin/**` are **client-rendered shells**. `account/layout.tsx` wraps everything in
    `AccountShell`, which mounts `<AuthProvider realm="customer">` and a `Guarded` component. Data comes
    from the API via `useApi()`. Detail pages use query strings (`/account/locker/item/?id=…`) because the
    export cannot have dynamic routes.
  - `/shop/<slug>/` pages are generated at build time from a catalogue snapshot
    (`frontend/scripts/snapshot-catalog.mjs`). `/shop/item/?slug=` is the runtime fallback.
- **Page content lives in four places (this matters for every copy edit):**
  1. `frontend/src/i18n/en.ts` and `frontend/src/i18n/site-en.ts`, read through `t('dotted.key')`. This is
     the main source of public and account copy. There is only an English dictionary.
  2. `shared/src/site.ts` (`BRAND`, featured destinations, transit ranges, presets). Shared with the backend.
  3. **Admin-editable database content** served by `GET /public/content/{slug}`: legal pages, FAQ and
     home banner (`backend/src/services/content.ts`, `MANAGED_SLUGS`). Defaults are in
     `backend/src/services/legal-defaults.ts`. Edited in `/admin/content/`.
  4. **Admin configuration** (`PlatformConfig`, DynamoDB): fees, service availability, carrier rate cards,
     support/grievance emails, WhatsApp number. Defaults in `shared/src/config.ts`.
  - Copy such as `Get started` can therefore come from the dictionary **or** from a database record that
    a code change will not touch. See Risks.
- **Backend:** API Gateway v2 + Lambda. Routers in `backend/src/api/{public,customer,admin}-routes.ts`
  call services in `backend/src/services/*`. Storage is DynamoDB single table (`dynamo-store.ts`), or
  `memory-store.ts` locally.
- **Hosting:** Terraform in `infrastructure/`. The dev site (`dev.rootslocker.com`) is deployed by
  `.github/workflows/deploy*.yml`. `NEXT_PUBLIC_*` values are baked in at build time.

## 2. Audit area → responsible files

| Audit area | Files / components |
| --- | --- |
| Framework, routing, layouts | `frontend/next.config.mjs`; `frontend/src/app/layout.tsx` (root, skip link, local banner); `app/(public)/layout.tsx`; `app/account/layout.tsx`; `app/admin/**`; `app/sitemap.ts`, `robots.ts`, `manifest.ts` |
| Public pages (home, plans, how it works, FAQ, locker, shopper, shop, hampers, festival pages, contact, legal) | `app/(public)/**/page.tsx`; sections in `components/site/{Landing,PlansPricing,ServiceGrid,ParcelIllustration}.tsx` and `components/marketing/*`; copy in `i18n/en.ts` (`home`, `how`, `nav`, `faq`, `shop`, `hampers`, `locker` keys) and `i18n/site-en.ts` (`site.*`) |
| Header / desktop nav | `components/layout/SiteHeader.tsx` (`NAV` array lines 11-17; desktop nav `xl:` breakpoint; CTAs `createLocker`, `quoteCta`, `signIn`) |
| Mobile menu | Same file, `SiteHeader.tsx`: hamburger toggle, `#mobile-nav` panel, Escape-to-close. It shares `NAV` with the desktop nav and renders its own three CTAs. There is no separate component. |
| Footer | `components/layout/SiteFooter.tsx` (`PAGES`, `POLICIES`, `MORE` arrays; contact link via `contactHref()` in `lib/site.ts`); copyright string `site.footer.rights` |
| Brand / logo / metadata | `shared/src/site.ts` (`BRAND`); `components/brand/Logo.tsx`; `lib/seo.ts`; `app/manifest.ts`; `frontend/public/**`; `docs/brand.md` |
| Shipping calculator UI | `components/site/shipping/ShippingCalculator.tsx` (form, presets, validation), `ShippingResultCard.tsx` (result), `QuoteRequestForm.tsx` (quote request); route `app/(public)/shipping-calculator/`; copy `i18n/site-en.ts` → `site.calc.*`, `site.quote.*` |
| Calculator rate data | `shared/src/shipping-rates.ts` (the only seeded dataset is `DHL_EXPRESS_2026_BENCHMARK`, `UNVALIDATED`, visible only in local/test/dev/staging); admin rate cards in `PlatformConfig.carriers[].rateCard` (`shared/src/config.ts`, editor at `app/admin/config/page.tsx`, validation in `backend/src/services/config.ts`); `GET /public/config` → `lib/public-config.ts` (`usePublicConfig`) |
| Chargeable-weight rounding | `shared/src/shipping-estimates.ts`: `volumetricWeightKg` (L×W×H ÷ divisor, rounded to 2 dp), `chargeableWeightKg` (max(actual, volumetric), **rounded up** to `roundUpToKg`, default **0.5 kg**; float-safe via `Math.round(x*1e6)/1e6`), `zoneRateInr`, `carrierWeightRule`. Dataset divisor/step: 5000 / 0.5 kg. |
| "No reliable rate data" decision | `shared/src/shipping-estimates.ts` → `estimateService()` and `quoteRequired()`. Reasons: `NO_RATE_DATA` (no usable dataset for that service; **always the case for ECONOMY**), `WEIGHT_NOT_COVERED` (no exact row for the chargeable weight; no interpolation), `DESTINATION_NOT_COVERED`. Order: verified → admin rate cards (cheapest) → public benchmarks. Usability gate: `isDatasetUsable()` in `shipping-rates.ts`. Strings: `site.calc.quoteReason.*` in `site-en.ts` (~line 298). Server copy: `POST /public/shipping-estimate` (`backend/src/api/public-routes.ts:36`) and `backend/src/services/quote-requests.ts` |
| Plans & Pricing rate table | `components/site/PlansPricing.tsx` (uses the same estimate engine) |
| "Can I Ship This?" UI | `app/(public)/can-i-ship-this/`; `components/ship-check/{ShipChecker,ShipCheckResult,ItemShipCheck}.tsx`; copy `site.shipCheck.*` in `site-en.ts` (~line 340-410) |
| Checker result headline | `ShipCheckResult.tsx:171-178`: sub-line `site.shipCheck.resultTitle` ("Result for {{country}}") and headline `site.shipCheck.status.<status>` (`data-testid="ship-check-status"`). The status comes from `evaluateShipCheck()` in `shared/src/ship-check.ts` (~line 205). Also `site.shipCheck.statusIntro.*`, `reviewReason.*`. **The labels are duplicated** in `SHIP_STATUS_LABEL` (`shared/src/ship-check.ts:253`, used for WhatsApp messages). |
| Checker rule sources | Seed: `rootslocker_seed_rules.json` (root), converted by `shared/src/ship-check-dataset.ts`; loaded with `npm run ship-check:seed` (`backend/src/scripts/ship-check-seed.ts`). Stored in DynamoDB via `backend/src/data/ship-check-repos.ts`. Logic in `backend/src/services/ship-check.ts`, admin tools in `ship-check-admin.ts`, HS classifier in `backend/src/integrations/hs-classifier.ts` (Anthropic SDK). Review lists: `RULES_TO_REVIEW.md`, `rootslocker_rules_review.csv`. Docs: `docs/ship-check.md`, `docs/ship-check-research.md`. Admin UI: `app/admin/ship-check/page.tsx`, `components/admin/AdminShipCheck.tsx` |
| Account shell, nav, auth guard | `components/account/AccountShell.tsx` (`NAV`, `Guarded`, `ProfileContext`, `useProfile`) |
| Account: locker | `app/account/locker/page.tsx`, `locker/item/page.tsx`; `backend/src/services/locker.ts`; `components/ui/workflow.tsx` |
| Account: expected packages | `app/account/packages/new/page.tsx` (registers a `LockerItem` with status `EXPECTED`); `locker.ts`; `ItemShipCheck.tsx` |
| Account: shopping list | `app/account/shopping-list/page.tsx`; `backend/src/services/shopping-list.ts` (ship-check per item, `check-all`) |
| Account: shopping requests | `app/account/shopping-requests/{page,new,view}`; `backend/src/services/shopping.ts`; `shared/src/workflows.ts` (`SHOPPING_REQUEST_TRANSITIONS`) |
| Account: quotations | `app/account/quotations/{page,view}`; `backend/src/services/quotations.ts`; `shared/src/pricing.ts`; admin builder `components/admin/QuotationBuilder.tsx` |
| Account: shipments | `app/account/shipments/{page,new,view}` (the "Select items to ship together" step lives in `i18n/en.ts` → `selectForShipping`); `backend/src/services/shipments.ts`; `shared/src/workflows.ts` |
| Account: payments | `app/account/payments/page.tsx`; `backend/src/services/payments.ts`; `integrations/{payments,razorpay}.ts`; `frontend/src/lib/razorpay.ts`; `docs/payments.md` |
| Account: gifts | `app/account/gifts/{page,new,view}`; `backend/src/services/gifts.ts`; `shared/src/gifts.ts`; public side `(public)/gift-hampers`, `festival-boxes`, `diwali`, `onam`, `shop/*` |
| Account: support | `app/account/support/{page,new,view}`; `backend/src/services/support.ts`; public contact via `components/marketing/ContactForm.tsx` → `POST /public/contact` |
| Account: profile / onboarding / notifications | `app/account/{profile,onboarding,notifications}`; `components/account/AddressForm.tsx`; `backend/src/services/{profile,notifications}.ts` |
| Item status vs shipment status | `shared/src/statuses.ts` (`LOCKER_ITEM_STATUSES`: 9 values; `SHIPMENT_STATUSES`: 14 values), transitions in `shared/src/workflows.ts` (`LOCKER_ITEM_TRANSITIONS`, `SHIPMENT_TRANSITIONS`), types in `shared/src/types.ts`. Display labels: dictionary keys `status.<entity>.<VALUE>` in `i18n/en.ts` via `StatusBadge` in `components/ui/index.tsx:88`. See §5. |
| Auth / session | `frontend/src/lib/auth/{client,cognito,local-dev,AuthProvider,types}.ts`; env flags in `lib/env.ts`; backend `auth/context.ts`, `auth/local-dev.ts`. Two realms (`customer`, `admin`), two Cognito pools. See §6. |
| Public header ↔ signed-in state | **Not connected.** See §6. |
| Form validation | Public forms: `noValidate` + custom inline errors, with `aria-invalid` and `aria-describedby` (`QuoteRequestForm`, `ShippingCalculator`, `ContactForm`, `ShipChecker`; field primitives in `components/ui/index.tsx`). Account forms: native `required`/`min`/`max` attributes, with no `noValidate` (e.g. `packages/new`, `profile`, `gifts/new`). Server-side zod in `backend/src/lib/validation.ts`. |
| Currency / FX | `shared/src/currency.ts` (integer minor units, `convertFromInr`, `formatMoney`); `frontend/src/lib/format.ts` (`inr`, `inCurrency`); rate fetch `backend/src/integrations/fx.ts` (ECB via Frankfurter, AED derived from the 3.6725 peg); service `backend/src/services/exchange-rates.ts`; daily job in `handlers/scheduled-jobs.ts` (09:00 IST, per `docs/admin-guide.md`). Base currency INR; supported: INR, JPY, USD, GBP, EUR, AUD, SGD, AED. |
| Config / admin | `shared/src/config.ts`, `backend/src/services/config.ts`, `app/admin/config/page.tsx` |
| Analytics | `frontend/src/lib/analytics.ts` (`track()`), toggled by `NEXT_PUBLIC_ANALYTICS_ENABLED` |
| Tests | `shared/src/__tests__` (5 files), `backend/src/__tests__` (11), `frontend/src/**/__tests__` (2), `tests/integration` (4), `tests/e2e` (8 Playwright specs), `tests/smoke/smoke.mjs`; CI `.github/workflows/ci.yml` |

## 3. Commands

Requires Node 22 (`nvm use`). Everything runs from the repo root.

```bash
# install (CI uses npm ci)
npm ci

# run locally: API on :4000 (in-memory, seeded) + web on :3000
cp frontend/.env.example frontend/.env.local
npm run dev                     # or: npm run dev:api / npm run dev:web

# static checks
npm run lint                    # eslint in backend + frontend (shared/tests have no lint script)
npm run typecheck               # tsc --noEmit in shared, backend, frontend, tests
npm run format:check            # prettier (NOT part of CI, see baseline)

# tests
npm test                        # unit: shared + backend + frontend (vitest)
npm run test:integration        # handlers + in-memory store (set DYNAMODB_ENDPOINT for DynamoDB Local)
npm run build:e2e -w frontend && npm run test:e2e   # Playwright (needs a browser)

# build
npm run build                   # backend Lambda bundles + frontend static export (frontend/out)
```

**Seed / test data.** Local mode uses `backend/src/local/seed.ts`, loaded into the in-memory store at
start-up (resets on restart). The sample data is marked SAMPLE: carriers and rates, warehouse, products,
and the support/grievance emails. The sign-in code is `123456`. `/dev-login/` signs in as seeded customers
(Aiko, Japan; Rahul, UK) or as any admin role. The ship-check rules need `npm run ship-check:seed`
(see `docs/ship-check.md`). The local banner says "LOCAL DEVELOPMENT MODE".

## 4. String occurrences (to be edited later)

Case-insensitive search of tracked source, tests and docs (excluding `node_modules`, `.git`, lockfile).
"UI" means user-visible text. "Dictionary" means `frontend/src/i18n`.

### "Get started"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/site-en.ts:74` | `serviceCta.AVAILABLE: 'Get started'` (UI, service cards) |
| `frontend/src/i18n/en.ts:64` | `getStarted: 'Get Started'` (UI; capital S) |

### "Enquire"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/site-en.ts:17` | `status.ENQUIRE: 'Enquire'` (badge label) |
| `frontend/src/i18n/site-en.ts:74` | `serviceCta.ENQUIRE: 'Enquire'` (button label) |
| `tests/e2e/public.spec.ts:17` | E2E asserts the exact text `Enquire`; **will break on a copy change** |
| `shared/src/site.ts:39,42`; `shared/src/config.ts:182-188`; `frontend/src/components/site/ServiceGrid.tsx:10`; `frontend/src/app/admin/config/page.tsx:38`; `docs/website.md:15` | The `ENQUIRE` enum value / code identifier (not UI text; do not rename it casually since it is stored in saved config) |

### "anywhere in the world"
| Location | Notes |
| --- | --- |
| `shared/src/site.ts:16` | `BRAND.coreMessage` |
| `frontend/src/i18n/site-en.ts:22` | `home.heroTitle`, **the H1** |
| `frontend/src/i18n/en.ts:69` | `home.heroText`, also the site meta description fallback (`app/layout.tsx`) |
| `frontend/src/i18n/en.ts:133` | Gift-hamper `pageTitle` |
| `tests/e2e/public.spec.ts:7` | E2E asserts the exact H1 text |
| `README.md:6` | Not UI |

### "Consolidate and repack to save"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:121` | In the locker `points` list |

### "one of the main ways to save"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:285` | FAQ "Can you combine items from different sellers?". Note the FAQ can also be overridden by the admin `faq` content record. |

### "small daily storage fee"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:284` | FAQ "How long can you store my items?" |

### "We photograph every item"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:307` | FAQ "What if an item arrives damaged?" |

### "Photos of every package"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:121` | "Photos of every package on arrival", same line as "Consolidate and repack to save" |

### "Basic external condition check"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/site-en.ts:130` | Plans & Pricing → included list |

### "Europe"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:278` | FAQ "Which countries do you ship to?" ("Asia, the Middle East, Europe, North America and Oceania") |
| Non-UI | `README.md:7`; `shared/src/ship-check.ts:46` (comment); `backend/src/integrations/fx.ts:22` (comment, "European Central Bank"); `docs/admin-guide.md:106`; `rootslocker_seed_rules.json:12` (`"EU": "European Union …"`); `tests/e2e/ship-check.spec.ts:80` (asserts the EU group is **not** a selectable option) |
| Note | `FEATURED_DESTINATIONS = ['JP','US','GB','CA','AU','AE']` (`shared/src/site.ts:23`): the calculator has **no** EU country, only GB. |

### "New hampers are coming soon"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:148` | `empty: 'New hampers are coming soon.'` (empty state of the hamper listing) |

### "No products are available"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:340` | `empty: 'No products are available in this collection yet.'` (shop listing) |

### "we will not guess"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/site-en.ts:300` | `site.calc.quoteReason.WEIGHT_NOT_COVERED`: "Our rate data does not cover a chargeable weight of {{weight}} kg, so we will not guess." |

### "Select items to ship together"
| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts:493` | `selectForShipping` (account locker) |

### "mailto:support@rootslocker.com"
| Location | Notes |
| --- | --- |
| **No literal match.** | The string does not exist anywhere in the repo. |
| `frontend/src/lib/site.ts:7,14` | `contactHref()` builds `mailto:${NEXT_PUBLIC_CONTACT_EMAIL}`, or falls back to `/contact/` when the variable is empty. `frontend/.env.example:22` leaves it **empty**. Used in `SiteFooter.tsx:38` and `QuoteRequestForm.tsx:143`. |
| `shared/src/config.ts:226` | `supportEmail: 'support@rootslocker.com'`, the default admin config; fills `{{supportEmail}}` in the legal pages (`legal-defaults.ts`). |
| `backend/src/local/seed.ts:51` | Seed copy of the same email (also `support@rootslocker.local` at line 25, a staff persona). |
| Open point | Whether the deployed dev/prod build sets `NEXT_PUBLIC_CONTACT_EMAIL` is not visible from the repo (set in the build environment). `docs/go-live-gaps.md:12` lists it as a pre-launch to-do. Check on the live site. |

### "ROOTSLOCKER"
About 130 occurrences in 58 files (incl. docs, infra and SVGs). The ones that matter for copy:

| Location | Notes |
| --- | --- |
| `frontend/src/i18n/en.ts` | 22 lines: 11 `brand.name`; 73 `flowHub`; 78 `trustTitle`; 85 `closingTitle`; 90, 95, 98, 106, 108 (home / how-it-works); 135 `campaignAlt`; 277, 279 (FAQ); 323 shop title; 367 `footer rights`; 371-372, 405, 420 (auth); 571, 590 (quotation / payment); 646 `team`; 804 network error |
| `shared/src/site.ts:12-13` | `BRAND.name`, `BRAND.legalName` ('ROOTSLOCKER GLOBAL PRIVATE LIMITED') |
| `frontend/src/components/layout/SiteHeader.tsx:41`; `account/AccountShell.tsx:63` | `aria-label` "ROOTSLOCKER home" / "ROOTSLOCKER dashboard" |
| `frontend/src/lib/{seo,api}.ts`, `app/manifest.ts`, `lib/razorpay.ts`, `lib/auth/{cognito,types}.ts`, `components/marketing/ProductDetail.tsx`, `app/(auth)/layout.tsx`, `app/admin/content/edit/page.tsx` | Metadata, error text, TOTP issuer, etc. |
| `backend/src/services/legal-defaults.ts` (10), `enquiry-emails.ts` (3), `support.ts`, `payments.ts`, `gifts.ts`, `notifications.ts`, `notification-templates.ts`, `exchange-rates.ts`, `integrations/{storage,payments}.ts` | Legal text, emails, notification templates, payment descriptors |
| `shared/src/{statuses,config,pricing,countries,shipping-estimates}.ts` | Mostly comments and a few customer-facing strings (`statuses.ts` has 6) |
| `infrastructure/**`, `package.json`, `.gitignore`, `docs/**`, `README.md`, SVG assets | Non-UI |
| Mixed casing | **22 uses of `RootsLocker`** in `frontend/src`, `shared/src`, `backend/src` (e.g. `site.shipCheck.status.restricted` "Not shippable by RootsLocker", `SHIP_STATUS_LABEL`). Brand spelling is inconsistent. `grep -rn "RootsLocker" frontend/src shared/src backend/src` lists them. |

## 5. Item status vs shipment status

- `LockerItem.status` (9 values): `EXPECTED → RECEIVED → INSPECTION_PENDING → STORED → CONSOLIDATION_REQUESTED → PACKED → READY_TO_SHIP → SHIPPED → ARCHIVED`.
  `STORED` can also go directly to `CONSOLIDATION_REQUESTED` or `PACKED`.
- `Shipment.status` (14 values): `CONSOLIDATION_REQUESTED → PREPARING → QUOTATION_PENDING → PAYMENT_PENDING → PAID → PACKED → LABEL_CREATED → PICKED_UP → IN_TRANSIT → CUSTOMS → OUT_FOR_DELIVERY → DELIVERED`, plus `EXCEPTION` and `CANCELLED`.
- **Relationship:** one-to-many via `Shipment.itemIds[]` and the back-reference `LockerItem.shipmentId`
  (`shared/src/types.ts`). The two statuses are **separate fields kept in step by code**, not derived.
  `backend/src/services/shipments.ts` sets items to `CONSOLIDATION_REQUESTED` and sets `shipmentId` on create
  (~line 125). On a shipment status change it writes a mapped item status to every item (~line 254-257).
  On `CANCELLED` it clears `shipmentId`.
- Both enums share the name `CONSOLIDATION_REQUESTED` and `PACKED`, so UI labels for the two entities must
  stay in separate dictionary namespaces (`status.lockerItem.*`, `status.shipment.*`, at `i18n/en.ts` ~689-760).
- Shopping requests have their own status (`SHOPPING_REQUEST_STATUSES`, 10 values) and link to a locker item
  through `LockerItem.shoppingRequestId` and `shoppingRequestItemId`.

## 6. Auth / session and the public header

- Auth is client-side only. `AuthClient` (`lib/auth/types.ts`) has two implementations: `CognitoAuthClient`
  (`amazon-cognito-identity-js`, tokens in browser storage managed by the SDK) and `LocalDevAuthClient`
  (when `NEXT_PUBLIC_AUTH_MODE=local-dev`). `authClient(realm)` is cached per realm.
- `AuthProvider` is mounted **only** by `AccountShell` (customer) and `AdminShell` (admin). It loads
  `currentSession()` on mount. The API client sends the ID token as a `Bearer` header (no cookies).
- `Guarded` in `AccountShell` redirects to `/login/?next=<path>` when there is no session, and to
  `/account/onboarding/` when the profile is incomplete.
- **The public header is unaware of the session.** `(public)/layout.tsx` has no `AuthProvider`, and
  `SiteHeader` hard-codes "Sign in" and "Create locker" (desktop and mobile). A signed-in customer
  browsing a public page therefore sees "Sign in". Since the site is a static export with no cookies,
  the only way to know is to call `authClient('customer').currentSession()` client-side after hydration
  (or mount an `AuthProvider`). `useOptionalAuth()` already exists for components outside a provider.

## 7. Baseline: tests, lint, typecheck (2026-10-30, Node v22.22.0, fresh `npm ci`)

| Check | Command | Result |
| --- | --- | --- |
| Install | `npm ci` | OK (exit 0) |
| Lint | `npm run lint` | **Pass**, 0 warnings, 0 errors (eslint in backend and frontend only) |
| Typecheck | `npm run typecheck` | **Pass** (shared, backend, frontend, tests) |
| Unit tests | `npm test` | **Pass**: shared 5 files / 73 tests; backend 11 / 140; frontend 2 / 10. Total **223 tests**. |
| Integration | `npm run test:integration` | **Pass**: 4 files / 30 tests (in-memory store; DynamoDB Local **not** run) |
| Prettier | `npm run format:check` | **Fails**: "Code style issues found in 238 files". The check is not run in CI (`ci.yml` runs lint, typecheck and test only), and the existing code is not prettier-formatted. **Do not run `npm run format`**; it would rewrite the whole repo. Check only the files you change. |
| E2E (Playwright) | `npm run build:e2e -w frontend && npm run test:e2e` | **Not run** in this discovery pass (needs a build plus a browser). Run before the first change. |
| Production build | `npm run build` | **Not run** |
| `npm audit` / gitleaks / terraform | CI "Security scan" job | **Not run** |

## 8. Risks and unknowns

1. **Copy is split over several sources.** The strings in §4 are in the dictionary, but the FAQ
   (`faq` slug), legal pages and the home banner can also be **overridden by database records** edited in
   `/admin/content/`. A code edit may not appear on the dev site if a saved record shadows it. The
   deployed dev data is not visible from the repo. Check `/admin/content/` before editing FAQ text.
2. **E2E tests assert exact copy** (`tests/e2e/public.spec.ts:7` for the H1, and `:17` for "Enquire").
   Changing those strings requires updating the tests.
3. **`ENQUIRE` is a stored enum value** in saved `PlatformConfig.serviceAvailability`. Change only the
   label (`site-en.ts` 17 and 74), never the key.
4. **Duplicated labels.** Checker status labels exist in both `site-en.ts` (`site.shipCheck.status.*`) and
   `shared/src/ship-check.ts` (`SHIP_STATUS_LABEL`). Both must be edited together or they drift.
   Hero copy is also duplicated in `shared/src/site.ts` (`coreMessage`) and `i18n/en.ts` (`home.heroText`).
   There are two dictionaries (`en.ts` and `site-en.ts`) with overlapping domains (`nav` vs `site.nav`).
5. **No `mailto:support@rootslocker.com` exists.** The footer's mailto depends on a build-time env var
   that `.env.example` leaves empty. Behaviour on the dev site is unknown. The `support@` default only
   reaches users through legal-page placeholders.
6. **Europe / audience mismatch.** The positioning lists Europe, but the calculator offers six
   destinations (JP, US, GB, CA, AU, AE) and the checker hides the EU group from selection. The FAQ says
   "Europe". Confirm intent with the business before editing that copy.
7. **Economy shipping has no rate data**, so the calculator always shows "No reliable rate data…". The
   DHL Express benchmark is `UNVALIDATED` and shown only outside production (`stage` = local, test, dev,
   staging), so **the dev site shows prices that production will not**. The dataset covers only 2, 5 and
   10 kg exact rows; any other chargeable weight (e.g. 0.5 kg steps) gives "we will not guess".
   Weight presets are 2/5/10 kg, but custom weights up to 70 kg are accepted (`ShippingCalculator.tsx:212`).
   That makes `WEIGHT_NOT_COVERED` the common outcome for custom weights.
8. **Header cannot show signed-in state** (see §6) and the mobile menu duplicates the CTA markup. Adding
   an auth-aware header requires a client-side check after hydration, so there will be a flash from
   "Sign in" to the account state on a static export.
9. **Validation approaches differ by design** (public `noValidate` + inline errors; account native). Any
   shared field component change in `components/ui/index.tsx` affects both.
10. **Brand spelling is inconsistent** ("ROOTSLOCKER" vs "RootsLocker", 22 mixed-case uses). Decide the
    canonical form before a global edit. `BRAND.legalName` should stay upper case.
11. **Static export + query-string routes.** Detail pages use `?id=`. New dynamic routes will not work
    without `generateStaticParams`; `/shop/[slug]` only works because of the build-time snapshot, which
    **fails the deploy** if the API or an image is unreachable.
12. **Prettier baseline is red (238 files)** and there is no lint for `shared` or `tests`. Keep diffs
    minimal and avoid running the formatter repo-wide.
13. **Not verified:** the live dev site (`dev.rootslocker.com`) was not visited; this audit is from source
    only. Playwright E2E, the production build, DynamoDB Local runs, and Terraform checks were not run.
    Account-module behaviour was mapped from routes and services, not exercised in a browser.

## 9. Lighthouse (mobile), before and after Phase 5 (2026-11-07)

Method: Lighthouse 12 (default mobile emulation and throttling), Chromium headless, median of 3 runs per page, against the static export (`npm run build:e2e`) served by `tests/e2e/serve-static.mjs` on localhost with the local API. That server does not compress responses and the test stage sends `noindex`, so absolute scores are lower than on a real host: the SEO score is stuck at 66 only because of the `is-crawlable` audit. Compare the columns, not the absolute numbers; re-measure on the dev site.

"Before" is `develop` at the Phase 4 merge; "after" is this branch.

| Page | Before: perf / a11y / best-practices / SEO | After: perf / a11y / best-practices / SEO | Before: FCP / LCP / TBT / CLS | After: FCP / LCP / TBT / CLS |
| --- | --- | --- | --- | --- |
| Home | 78 / 100 / 100 / 66 | 78 / 100 / 96 / 66 | 1.8 s / 5.6 s / 54 ms / 0.00 | 1.8 s / 5.5 s / 65 ms / 0.00 |
| Plans & Pricing | 75 / 100 / 100 / 66 | 77 / 100 / 100 / 66 | 2.1 s / 6.7 s / 57 ms / 0.02 | 2.1 s / 5.9 s / 64 ms / 0.02 |
| Calculator | 79 / 100 / 100 / 66 | 77 / 100 / 100 / 66 | 1.4 s / 4.9 s / 52 ms / 0.11 | 1.4 s / 5.2 s / 74 ms / 0.11 |
| FAQ | 81 / 100 / 100 / 66 | 81 / 100 / 100 / 66 | 1.7 s / 5.0 s / 62 ms / 0.00 | 1.7 s / 5.0 s / 50 ms / 0.00 |
| Legal (terms) | 56 / 98 / 100 / 66 | 82 / 98 / 100 / 66 | 1.4 s / 6.9 s / 132 ms / 0.43 | 1.5 s / 4.9 s / 58 ms / 0.00 |

What moved: **/legal/terms/ went from 56 to 82** (LCP 6.9 s to 4.9 s, layout shift 0.43 to 0) because the text is now in the first HTML instead of appearing after a "Loading…" spinner. Home, Plans & Pricing, Calculator and FAQ were already server-rendered, so their scores are unchanged within run-to-run noise (about ±3). The Home best-practices dip (100 to 96) is the browser asking for `/favicon.ico`, which gets a 404 because the site only ships `app/icon.svg` (a Lighthouse `errors-in-console` item). It is not new in this branch and whether Lighthouse sees it depends on timing; adding a `favicon.ico` to `frontend/public` would remove it.
