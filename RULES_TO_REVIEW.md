# Rules to review

Issues found while loading `rootslocker_seed_rules.json` (generated 2026-10-25). The seed was loaded
**exactly as given**: every rule and notice stays `verified: false`, with its status and customer
explanation unchanged. Nothing below has been "fixed" in the data. Each item needs a decision from
someone who checks the official source, then an edit in **Admin → Can I Ship rules**, or a corrected
seed file imported with **Import / export → Merge**.

Until a rule is verified, every result that uses it shows ❓ *We'll check this for you*.

## 1. Missing category: `wildlife_products`

`export.IN.wildlife_products` refers to a category that is not in `categories`. The loader adds it
as **"Wildlife products (ivory, shahtoosh, coral)"** with **no HS prefixes**, so the rule applies only
when the AI (or a customer correction) picks that category. Decide which HS prefixes belong to it
(for example 0507 ivory, 0508 coral, 5102 shahtoosh). Add them under **Categories & countries**.
Also add the category to the next seed file.

## 2. HS prefixes shared by more than one category

When a product has no AI category and its HS code matches one of these prefixes, all the listed
categories apply, and the strictest result wins:

| Prefix | Categories |
| --- | --- |
| 2106 | `milk_sweets`, `snacks_veg`, `ayurvedic_herbal` |
| 3004 | `ayurvedic_herbal`, `prescription_meds` |
| 1209 | `seeds_plants_fresh`, `religious_seed` |
| 1404 | `betel_gutkha`, `religious_seed` |
| 3307 | `perfume_attar`, `religious_metal` |

For example, an unrecognised sweet under 2106 can come out ❌ in a country that bans Ayurvedic
products. The AI normally picks one category, so this only affects the HS-code fallback. Consider
moving each prefix to a single category, or using longer (6-digit) prefixes.

These prefixes nest across categories. The longer prefix wins, which looks intended:

- `07` (`seeds_plants_fresh`) contains `0713` (`rice_grains_pulses`).
- `08` (`seeds_plants_fresh`) contains `080280` (`betel_gutkha`).
- `1211` (`ayurvedic_herbal`) contains `121190` (`sandalwood`).

## 3. Quantity limits in units the checker can't compare

The checker compares the customer's quantity only with **per-piece** limits:

- JP cosmetics: 24 pieces per item.
- JP perfume: 24 pieces per item.

All other limits are shown as text in the explanation:

- `kg`: CA snacks, spices, tea, pickles (20 kg) and fish (10 kg).
- `months supply` / `days supply`: medicines and Ayurvedic products for JP, US, AU and AE.

Customers enter a count, not a weight or a supply length, so these limits never turn a result into ⚠️
on their own. Their rule status (`limited`) still does. No change is needed unless you want weight
entry.

## 4. Conflicts with earlier research (`docs/ship-check-research.md`)

The earlier India → Japan research found official sources that read differently from the seed. The
seed text was kept. Please check:

| Rule | Seed says | Earlier finding |
| --- | --- | --- |
| `import.JP.dairy_ghee` | ❌ Not shippable by RootsLocker (needs an export inspection certificate) | Japan's Animal Quarantine Service dairy page lists *"exempted goods: butteroil (including ghee)"* under HS 0405 ([AQS](https://www.maff.go.jp/aqs/topix/dairy_products_en.html)). |
| `import.JP.rice_grains_pulses` | ❌ Not shippable by RootsLocker (phytosanitary certificate) | Japan Customs allows personal imports of rice up to **100 kg per person per year**, with a report ([Customs 3104](https://www.customs.go.jp/english/c-answer_e/kojin/3104_e.htm)). The seed's reason (phytosanitary certificate) may still be right for parcels; confirm which applies. |
| Peacock feathers | No rule | India prohibits exporting peacock tail feathers and articles made from them ([DGFT via TaxGuru](https://taxguru.in/dgft/export-peacock-tail-feathers-including-handicraft-items-articles-thereof-199899.html)). Consider an export rule on `050590`, or adding the prefix to `wildlife_products`. |

The done-when check "Basmati → ❌ JP" relies on the seed's Japan rice rule. If you change that rule
after checking, that expectation changes too.

## 5. Rules and notices with no source

54 of 120 rules have `source_url: null`. Almost all are low-confidence "allowed" defaults:

- **Import**, every destination: `clothing`, `books`, `religious_metal`, `jewellery`,
  `electronics_battery`.
- **Import**, every destination except JP: `cosmetics` and `perfume_attar`.
- **Export (IN):** `antiques` (medium confidence) and `jewellery`.
- **Carrier (ALL):** `electronics_battery`, `perfume_attar`, `pickles_veg`, `dairy_ghee`,
  `prescription_meds`.

Add a source before verifying each rule. The carrier rules should cite your shipping partner's own
restricted-items list. The **US country notice** also has no source.

## 6. Research confidence

| Confidence | Rules |
| --- | --- |
| Low | 64 |
| Medium | 23 |
| High | 33 |

**To verify** lists low-confidence rules first.
