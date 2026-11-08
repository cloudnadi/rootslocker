# Repacking options

In the "ship selected" step (`/account/shipments/new/`) a customer can add three repacking options. Each shows its price, how it may change the weight, and how that may change the estimated shipping price.

| Option | Price (pricing configuration) | Effect on weight (estimate, editable) |
| --- | --- | --- |
| Remove seller boxes | `repackFeeInr` per shipment (₹250 by default) | lighter by 4% to 12% of the items' weight |
| Extra protection for fragile items | `fragileProtectionPerItemInr` per protected item (₹149 by default, **to be confirmed**) | +150 g per protected item |
| Gift preparation | `giftPackagingFromInr`, a starting price (₹199) confirmed on the quotation | +100 g |

Everything is edited in **Admin → Configuration** (fees, and the "Repacking: effect on weight" card). The weight effects are launch estimates to be confirmed; they are shown to customers as "may" and as ranges.

## How the numbers are produced

- `shared/src/repack.ts` holds the rules: `repackFeeLines`, `repackWeightDelta`, `buildRepackPreview`. The server calls them from `POST /me/shipping-estimate` (the page asks again when the choices change), so the page shows exactly what the backend works out.
- The shipping effect re-prices the cheapest carrier estimate at the changed weight (same dimensions). Carriers charge by chargeable weight, the greater of actual and volumetric weight, so a lighter parcel does not always cost less: the page says so, and says "no shipping estimate for this route yet" when no rate card covers the destination.
- Extra protection is per item: the customer ticks the items to protect (those already flagged fragile in the locker are the starting point).

## What is stored and charged

- `POST /me/consolidations` accepts `repackOptions: { removeSellerBoxes, fragileItemIds, giftPreparation }` (the older `repack: true` still means "remove seller boxes"). Fragile items must be in the shipment.
- The shipment keeps `repackOptions` with the **fee and weight change the customer was shown**, and `repackRequested`.
- Staff see the choices on the shipment, and the quotation builder is pre-filled: "Repacking: remove seller boxes", "Repacking: gift preparation", and the number of fragile items. The quotation lines (`PACKAGING`) are priced from the same configuration, so GST invoices include them. Staff can still adjust the quotation (for example when gift preparation needs more than the starting price).
- Customers see what they chose, with the estimated fee, on the shipment page.
