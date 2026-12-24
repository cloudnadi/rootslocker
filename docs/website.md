# Public website: landing, Plans & Pricing, Shipping Calculator

| Route | Purpose |
| --- | --- |
| `/` | Landing page: hero, problems we solve, how it works, services (with availability), why RootsLocker, destinations, FAQ, final CTA |
| `/plans-pricing/` | Cost components, the three plans, optional services, economy vs express, rate reference table, pricing policy |
| `/shipping-calculator/` | Shipping estimate + "Request a Confirmed Quote" form. `?country=JP` pre-selects a destination |
| `/pricing/`, `/international-shipping/` | Old URLs — redirect to the pages above (not indexed) |

## Where every number comes from

| What | Source | How to change |
| --- | --- | --- |
| Service fees (Personal Shopper %, minimum, forwarding & consolidation per outbound shipment, concierge "from", gift packaging "from", shipping handling fee % and minimum, storage) | `PlatformConfig` — the same values the quotation engine charges | **Admin → Configuration** (versioned, audited). Defaults in `shared/src/config.ts` |
| Service availability (Available / Enquire / Coming soon / Disabled) for the five services and optional services | `PlatformConfig.serviceAvailability` | Admin → Configuration ("Website service availability") |
| Storage rule (FAQ, India locker, Plans & Pricing, account Help) | `PlatformConfig.freeStorageDays` and `storageFeePerDayInr`, through the placeholders in `frontend/src/i18n/storage-en.ts`. `STORAGE_POLICY` in `shared/src/config.ts` is what the page shows before the live configuration loads, and what the FAQ structured data uses | Admin → Configuration (free days, storage fee). If the rule changes, also update `STORAGE_POLICY` and redeploy |
| Storage example, "free storage" in the included list, and the storage section of the Locker Terms | Shown once `storagePolicyConfirmed` is ticked | Admin → Configuration |
| Destination countries (calculator, Can I Ship This?, register, hampers, footer, FAQ, shipping policy) | `shared/src/destinations.ts` (one list; European countries are grouped under "Europe (N countries)") | **A code change** (no admin setting) |
| Brand, featured destinations, transit planning ranges, parcel content categories, weight presets, origin (India / Kerala) | `shared/src/site.ts` | Code change (reviewed) |
| Carrier rate data (benchmarks / verified rates), volumetric divisors, rounding and fuel surcharge | `shared/src/data/rate-card.json` (one row per carrier, service, destination and 0.5 kg step, each with `source` and `checked_on`) | `npm run rates:import` then `npm run rates:validate` — see `docs/rate-cards.md` |
| Admin-entered carrier rate cards ("configured estimates") | `PlatformConfig.carriers[].rateCard` | Admin → Configuration |
| Page copy | `frontend/src/i18n/site-en.ts` | Code change |
| Hero photo, analytics ("Contact us" links always go to `/contact/`) | `NEXT_PUBLIC_HERO_IMAGE`, `NEXT_PUBLIC_ANALYTICS_ENABLED` (see `frontend/.env.example`) | Build environment |

Launch defaults (proposed, all configurable): Personal Shopper **7 %, minimum ₹299**; forwarding &
consolidation **₹299 per outbound shipment** (receiving is included: per-item receiving fee ₹0);
concierge **from ₹999**; gift packaging **from ₹199**; shipping handling fee **max(10 % of the
carrier cost, ₹350)**. If an environment already has saved configuration, the saved values win —
update them in Admin → Configuration.

## The estimate engine (`shared/src/shipping-estimates.ts`)

Pure TypeScript, used by the calculator, the Plans & Pricing rate table and the backend (which
records the estimate the customer saw on each quote request). For each requested service
(economy / express) it returns one of:

| Estimate type | When | Shown as |
| --- | --- | --- |
| `verified_quote` | A `VERIFIED_RATE` dataset covers the destination and the exact chargeable weight, and has not passed `validUntil` | "Based on our current rates" |
| `published_tariff_benchmark` | A `PUBLIC_BENCHMARK` dataset covers it and may be used in this stage | "Public benchmark"; handling fee and total marked illustrative |
| `configured_estimate` | An admin rate card covers it (checked **before** public benchmarks) | "Based on our current rates" |
| `estimated_range` | The exact weight step has no row, but rows exist either side | "Estimated range" between those two published prices (handling fee on each end) |
| `quote_required` | Anything else | "We don't have a published rate for this yet…" with a button to the pre-filled quote form |

Rules: chargeable weight = max(actual, L×W×H ÷ divisor) rounded up to the carrier's step, using the
divisor stored **per dataset/carrier**. Rates are looked up for the **exact** chargeable weight row; a
missing row is never given one made-up figure (a range between the published rows either side, or a quote). Economy has **no seeded data**, so it always asks for a quote until real rates
exist. The handling fee is always a separate line from the carrier charge. Customers never see it apart: the calculator shows one shipping charge, and the customer's quotation pages and receipts fold the stored *Shipping handling fee* line into *International shipping* (`customerFacingLines` in `shared/src/pricing.ts`). The stored quotation, the admin quotation builder, finance reports and the GST invoice keep the two lines apart.

### Validating the DHL benchmark for production

`DHL_EXPRESS_2026_BENCHMARK` is **UNVALIDATED**. It is visible (labelled) only in `local`, `test`,
`dev` and `staging`; in **production** the calculator shows "Request a quote" instead. To publish it:

1. Check each country's zone and the 2 / 5 / 10 kg non-document rows, and the volumetric divisor
   and rounding, against the official DHL India 2026 rate guide (URL in the dataset).
2. Set `validation: { status: 'VALIDATED', by: '<name>', on: '<YYYY-MM-DD>' }` (and
   `volumetric.verified: true` if confirmed), update `lastUpdated`, and merge via a reviewed PR.

To add confirmed contract rates, add a `VERIFIED_RATE` dataset with `validUntil`; it takes
precedence over benchmarks and expires automatically.

## Admin rate cards (Admin → Configuration → Carriers)

Each carrier (`INDIA_POST` = economy; `DHL`, `FEDEX`, `UPS` = express) has zones of countries. A zone is
priced in one of two ways — amounts in **paise** (₹1 = 100):

```json
{ "zone": "Japan", "countries": ["JP"], "estimatedDays": { "min": 3, "max": 5 },
  "steps": [ { "upToKg": 0.5, "amountInr": 300000 }, { "upToKg": 1, "amountInr": 380000 },
             { "upToKg": 1.5, "amountInr": 460000 }, { "upToKg": 2, "amountInr": 540000 } ] }
```

- **Weight steps** (recommended — copy the carrier's tariff table): the price is the first step whose
  `upToKg` is at or above the chargeable weight. Enter every row of the carrier's table for exact
  prices; with fewer rows, weights in between are priced at the next step up. Weights above the last
  step are **never priced** — the customer is asked to request a quote.
- **Straight line**: `"baseInr"` + `"perKgInr"` × chargeable weight — an approximation.
- Chargeable weight = max(actual, L×W×H ÷ `volumetricDivisor`), rounded up to the carrier's
  `weightStepKg` (default 0.5 kg).
- **Per-kg steps**: a step may give `"ratePerKgInr"` instead of `"amountInr"` — price = rate ×
  chargeable weight (e.g. "11–20 kg: ₹1,050/kg"). Use `"fromKg"` on the first step when a service has
  a minimum weight; lighter parcels get "Request a quote".
- Saving is rejected for steps out of order, a step with both or neither of `amountInr` /
  `ratePerKgInr`, `fromKg` above `upToKg`, ₹0 prices, zones with no prices, or transit max < min.

### Vendor / forwarder services

Any carrier `code` can be added (e.g. `USA_EXPRESS_DP`) with these optional fields:

| Field | Meaning |
| --- | --- |
| `serviceType` | `EXPRESS` or `ECONOMY` — which calculator row it prices (required for custom codes) |
| `vendor` | Internal note of who supplies the rate. **Never sent to the website.** |
| `dutiesIncluded` | `true` for duty-paid services: the result lists destination duty as included |
| `validUntil` | `YYYY-MM-DD`; the card stops being used after that day (offers expire on their own) |
| `extraCharges` | Short customer-facing notes shown under "Not included" (e.g. per-item surcharges) |

The `name` is what customers see. When several services cover a destination and weight, the calculator
shows the **cheapest** one for each speed. The RootsLocker handling fee is added on top as usual.

Results appear as "Based on our current rates" in the calculator and rate table, and
in the customer's shipment estimate.

## Quote requests

`POST /public/quote-requests` validates everything server-side (same rules as the browser, plus
parcel dimensions, contents description and privacy consent; the origin PIN and the destination
postal code are optional and checked only when given), then stores a **SHIPPING_QUOTE** ticket with the shipment details and the
estimate shown. The team handles it in **Admin → Support**. Spam: hidden honeypot field + AWS WAF
rate limits on `/public/*`.

### Enquiry e-mails (quote requests and contact messages)

- **Team alert** to every address in Admin → Configuration → *Website enquiry e-mails*
  (`enquiryAlertEmails`), with the full details, a link to the ticket and **Reply-To set to the
  customer**. Until an address is set, Configuration shows a warning.
- **Acknowledgement** to the customer with their reference (`enquiryAcknowledgements`, on by default).
- Both are **best-effort**: if SES refuses a message (e.g. still in sandbox mode), it is logged and the
  request still succeeds. The API returns `acknowledgementSent`, and the website only says "we have
  emailed a confirmation" when the acknowledgement was actually accepted by SES.

## Accessibility & SEO

Semantic headings and landmarks, labelled fields with inline errors (`aria-invalid` /
`aria-describedby`), keyboard-operable radio "pills", an Escape-to-close mobile menu, visible focus
rings, reduced-motion support. Colour pairs checked to WCAG AA (≥ 4.5:1). Each route has its own
title, description, canonical URL and Open Graph tags; the FAQ has FAQPage structured data; the
sitemap lists the new routes.

### Shop product pages

Every published (or out-of-stock) product gets a static page at **`/shop/<slug>/`**, built with
the rest of the site: its name, description, price, images, title, meta description, canonical
URL, Open Graph image and Product structured data are in the HTML, so search engines can read
it without running JavaScript. The page then loads live data (current price and stock, and the
visitor's country restrictions); **Add to cart** waits for it. Product pages are in the sitemap,
and the shop, gift-hamper, Diwali and Onam listings show the same products in their HTML.

How it works: before `next build`, `frontend/scripts/snapshot-catalog.mjs` reads
`GET /public/products` and copies each product's images into the site
(`/catalog/<slug>/<n>.<ext>`), because the API's image links expire after an hour. The snapshot
is gitignored. A real deployment **stops** if the API or an image can't be read, so a deploy
never silently removes the shop pages; local and test builds carry on without them. The slugs
`item` and `cart` are reserved and keep the fallback URL below.

**Publishing new products.** A product published or edited after the last build is live
straight away at `/shop/item/?slug=<slug>` (rendered in the browser, `noindex`). It gets its own
page, and changes appear in search results, at the next build: any deploy, or **Actions → Publish
shop pages → Run workflow**, which rebuilds and uploads the frontend only (a few minutes; run it for
production only when you mean to). Locally: `scripts/deploy-frontend.sh <env>`.
The old URL redirects to the product's own page once it exists. A product unpublished after a
build keeps its static page until the next build, which then says it is no longer available and
can't be added to the cart.

## Calculator: fuel surcharge, all-in total, transit

- **Fuel surcharge** is dated config on the rate dataset (`fuel_surcharge` in `shared/src/data/rate-card.json`). A missing or 0% value hides the line (the card says fuel is not included); never shown as "0%".
- **"Which service?"** adds the service fee on top of the shipping total: *Ship my own purchases* = the forwarding & consolidation fee (`packagingFeeInr`, once per shipment); *Personal Shopper* = `personalShoppingFeePct` of the product value, never below `minimumServiceFeeInr`. Both come from platform config (Admin → Pricing), not code. Personal Shopper needs a product value; without one no all-in total is shown. See `allInTotal` in `shared/src/shipping-estimates.ts`.
- **Transit** always uses `TRANSIT_ESTIMATES` in `shared/src/site.ts` (Express and Economy 3–7 business days; Economy "may be longer"), the same values as the public pages. A rate card's own day range is no longer shown in the calculator.
- Result labels: "Based on our current rates" (verified or admin-configured rates) and "Public benchmark".
