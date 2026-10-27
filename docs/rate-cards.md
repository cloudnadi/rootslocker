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
