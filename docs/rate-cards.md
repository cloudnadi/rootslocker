# Preparing carrier rate cards

Rate cards drive the shipping calculator, shop shipping estimates and customer shipment
estimates. They are **estimates only** — final prices are always quoted. Rates must come from your
carrier contracts or published tariffs; never guess them.

1. Copy `docs/templates/rate-card-template.csv` and fill one row per weight step:
   - `carrier`: `DHL`, `FEDEX`, `UPS` or `INDIA_POST` (or a custom service code).
   - `zone` / `countries`: the carrier's zone name and its countries (ISO codes, `;`-separated). A country may be in only one zone per carrier.
   - `min_days`, `max_days`: transit estimate.
   - `up_to_kg` plus **either** `amount_inr` (fixed price up to that weight) **or** `rate_per_kg_inr` (price per kg). Prices in rupees.
   - `from_kg` only on the first step of a service with a minimum weight.
   - Weights are looked up exactly (rounded up to the carrier step, default 0.5 kg), never interpolated; weights above the last step show "request a quote".
2. Convert and validate: `node scripts/rate-card-to-json.mjs rates.csv > rate-cards.json` (rupees → paise; rows without a price are skipped with a warning).
3. In **Admin → Configuration → Carriers**, paste each carrier's array from `rate-cards.json` into that carrier's `rateCard` field and save. Check the numbers on `/shipping-calculator/`.

Also confirm per carrier: volumetric divisor (usually 5000), weight step, whether duties are included (`dutiesIncluded`), expiry (`validUntil`) for promotional rates, and any surcharges to list in `extraCharges`.


## Rate data for the public calculator (`shared/src/data/rate-card.json`)

The website calculator and the Plans & Pricing table read **one structured file**: `shared/src/data/rate-card.json`.
It lists each carrier service once (`services`: carrier, service, type, source, volumetric rule, `fuel_surcharge`)
and one row per destination and 0.5 kg step (`rates`: `carrier`, `service`, `destination`, `weight_kg`,
`amount_inr_paise`, `source`, `checked_on`). Admin rate cards (above) still work and are checked first.

1. Put the carrier's tariff in a CSV with the columns `destination, weight_kg, amount_inr` (rupees), one row per 0.5 kg step.
2. If the carrier is new, add it under `services` in the JSON first (an Economy carrier needs `"service_type": "ECONOMY"`).
3. Import: `npm run rates:import -- --csv dhl.csv --carrier DHL --service "Express Worldwide" --source "DHL Express Service & Rate Guide India 2026" --checked-on 2026-11-02 --replace`
4. Check: `npm run rates:validate` (no gaps between a destination's lightest and heaviest weight, rows on the 0.5 kg grid, prices rise with weight, every row has a source and date) and `npm run rates:validate:launch` (every step from 0.5 to 30 kg for JP, US, GB, CA, AU, AE, with Economy and Express both present).
5. Keep the carrier's published fuel surcharge current in `services[].fuel_surcharge` (`{ "pct": …, "as_of": "YYYY-MM-DD", "source": "…" }`). It is **0% as of 9 Nov 2026** for DHL Express (set by RootsLocker until the carrier's figure is entered); carriers change it monthly, and `rates:validate` warns when the figure is over 35 days old. With no surcharge on file the calculator says it is not included. The calculator shows it as its own line with the percentage and date.

Currencies shown beside INR (JPY, USD, GBP, CAD, AUD, AED) are kept up to date by the daily exchange-rate job even when they are not in Admin → Configuration → supported currencies.
6. Set `validation.status` to `VALIDATED` (with name and date) once someone has checked the figures against the carrier's document; unvalidated data is never shown in production.

**What customers see when a weight has no exact row:** if rows exist either side, an *Estimated range* between those two published prices; otherwise (no rows, or heavier than the last row) a message that there is no published rate yet, with a button to the pre-filled quote form.

## Launch rate card template (`docs/templates/rate-card-launch.csv`)

A ready-to-fill sheet: INDIA_POST, DHL, FEDEX and UPS × Japan, United States, United Kingdom, Canada, Australia, United Arab Emirates and Europe (27 EU countries) × 0.5 kg steps from 0.5 to 30 kg (1,680 rows). **Prices are placeholders** taken from a Shoppre pricing API snapshot (2026-11-02): Shoppre's Express tier on DHL, FEDEX and UPS, its Economy tier on INDIA_POST, Germany's price for the whole Europe zone, INDIA_POST/Japan blank. They are a competitor's customer prices, not carrier rates, so replace them with your tariffs before launch.

1. Open the CSV in a spreadsheet and fill `amount_inr` in **rupees** for each row. The price applies up to `up_to_kg` (a 1.2 kg parcel is charged at the 1.5 kg row).
2. Leave a whole zone blank if a carrier does not serve it; it is left out. Do not leave gaps inside a zone.
3. Replace `min_days`/`max_days` (website planning defaults) with the carrier's published transit times.
4. Convert and check: `node scripts/rate-card-to-json.mjs filled.csv --strict > rate-cards.json` (`--strict` fails on any missing 0.5 kg step).
5. Paste each carrier's array into Admin → Configuration → Carriers (`rateCard`). Set `volumetricDivisor` (5000) there.

FedEx International Priority and Economy share one table. If their prices differ, use a separate carrier code for Economy with `serviceType` `ECONOMY`.

## Contracted rate cards (FedEx and India Post)

Imported from the owner's spreadsheets; the CSVs they came from are in `docs/rate-data/`. FedEx and the India Post parcel card were confirmed by the owner on 11 Nov 2026 (`VALIDATED`), so production uses them. India Post EMS (one quote) stays `UNVALIDATED` and is hidden in production.

**The FedEx card is valid 11 Nov to 31 Dec 2026** (fuel surcharge included in the rates; GST not stated). After 31 Dec the calculator stops using it and falls back to the DHL benchmark: load the 2027 card before then.

| Service | Type | Data | Notes |
|---|---|---|---|
| FedEx International Priority | Express, `VERIFIED_RATE` ("Based on our current rates") | All 28 destinations, every 0.5 kg from 0.5 to 30 kg (the card runs to 70.5 kg) | Zone rates (A–Q) from the account "Pandhal" card; each destination's zone is in `zones`. Wins over the DHL benchmark. |
| RootsLocker Economy (India Post International Air Parcel, FGN_AIR_PARCEL) | Economy, `VERIFIED_RATE` ("Based on our current rates") | All 28 destinations, whole kilos 1 to 20 kg, **India Post GST (18%) included** | From the owner's workbook, sheet "Official Rates incl GST" (Schedule III Table VI base postage + 18% GST), no buffer; origin PIN 673001; valid 30 Nov 2026 to **15 Jan 2027**; signed off by the owner 30 Nov 2026. Billed in whole kilos, 1 kg minimum. Above 20 kg: quote required. Shipping handling fee **12.5%** (India Post's own %, platform ₹350 minimum). Transit 5–10 business days. |
| India Post EMS | Economy, `VERIFIED_RATE` | One real account quote: 2 kg to Japan, ₹3,361.82 | |

To check before going live:
- **FedEx:** whether fuel surcharge and GST are included (the card does not say), the card's valid-from/valid-until dates, the US Western Region zone (no zone in the source; all of the US uses "rest of country", zone G), and the 5.5 kg price jump in most zones.
- **India Post:** load the next card before 15 Jan 2027 (after that the calculator says "quote required"); the volumetric divisor (5000 assumed).
- **DHL:** marked `PUBLIC_BENCHMARK` / `UNVALIDATED` (most rows are derived placeholders, not DHL's tariff), so it is hidden in production even if switched on.
- Not imported: the India Post ePacket prices (a separate service with only five 5 kg prices and a 5 kg limit), FedEx rates above 30 kg.

To refresh a card: edit the CSV, then `npm run rates:import -- --csv docs/rate-data/<file>.csv --carrier <FEDEX|INDIA_POST> --service "<service>" (India Post: "RootsLocker Economy") --source "<source>" --checked-on <date> --replace`, and `npm run rates:validate`.

## What the website shows is driven by the rate card and the admin screen

- **`shared/src/data/rate-card.json`, per service:** `display_name` (customer-facing offer name, e.g. "RootsLocker Economy"; replaces "carrier · service"), `transit` (planning window), `fuel_included` / `fuel_surcharge`, and `excludes` (the "Not included" lines on the result card). Edit these, not the website code.
- **Admin → Configuration → Shipping providers:** switch each provider on or off, and optionally set its own **shipping handling fee %** (blank = the platform-wide value). The **forwarding & consolidation fee** is one platform-wide fee for every provider (Admin → Configuration, *Forwarding & consolidation fee per outbound shipment*), so the locker, Plans & Pricing, the calculator and quotations always show the same figure; a per-provider forwarding fee saved before Dec 2026 is ignored and dropped at the next save. India Post has its own handling fee of 12.5%. The handling % applies in the calculator, Plans & Pricing, the locker "ship" and product shipping estimates (shown as carrier + handling) and quotations (the shipment's carrier); the ₹350 minimum is always the platform one.
- **Transit:** a service's `transit` in the rate card (or the admin zone's `estimatedDays`) is what customers see, so it can differ by carrier. The site-wide planning default is Economy 5–10 and Express 3–7 business days (`TRANSIT_ESTIMATES`).
- A service type that no switched-on provider offers (for example Express when DHL and FedEx are off) is left out of Compare and of quote requests.

## Carriers JSON for the admin screen (`docs/rate-data/carriers-config.json`)

The ready-to-paste "Carriers" JSON for Admin → Configuration, in the site's default format, built from `shared/src/data/rate-card.json`: India Post on (platform forwarding fee, 12.5% shipping handling, RootsLocker Economy, 1 kg steps, 1–20 kg, 5–10 days, valid to 15 Jan 2027), DHL, FedEx and UPS off, every price in paise. `backend/src/__tests__/carriers-config-file.test.ts` checks it passes the admin validation and matches the rate card price for price. Where the rate card has a validated rate it is used first; this JSON is the admin copy and also carries each provider's switch, fees and delivery days.
