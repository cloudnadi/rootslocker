# GST compliance review: billing and invoicing (Dec 2026)

Reviewed against the company's rule set (ROOTSLOCKER GLOBAL PRIVATE LIMITED, GSTIN 32AAQCR4888L1ZJ, state code 32).
Code at `main` after PR #167 (`d58ff31`). Items the rules mark **pending CA** are treated as unsettled: the finding is
that they are hard-coded, not that the current choice is wrong.

## Status (fixes in this PR)

Fixed, with tests: F1.1 (discounts deducted per line before tax; the GST on a checkout offer comes off the amount
payable), F1.2, F1.3 and F1.4 (place-of-supply rules now live in `GstSettings.placeRules`, editable in Admin → GST, with
the proposal as defaults), F1.5 (new kinds CONCIERGE, CONCIERGE_ON_GOODS, DELAYED_COLLECTION, CANCELLATION), F1.6,
F2.1 (mixed orders get an E invoice and a D invoice, linked), F2.2 (endorsement, "EXPORT INVOICE", destination country),
F2.4, F2.5, F2.6, F2.7 (reimbursements in their own block, out of the taxable value), F2.8, F2.10 (proposed SAC
defaults, per-product HSN, and an invoice with a blank SAC/HSN on a GST or export line is refused and staff alerted),
F3.6 (an issue claim per payment, so no number is burnt), F1.8 (every quotation adds GST on top by itself, per line, from
the GST settings; staff no longer type a tax rate).

Still open: F1.7 (state as a code at sign-up), F2.3 (customer GSTIN),
F2.9 (structured bank details and terms), F3.1 to F3.5 (credit notes on refunds, immutable corrections, receipt
vouchers, GSTR-1 export, reconciliation links). F1.4 for RootsLocker Credit (discount or payment) needs the CA.

The tests that go with this review are `shared/src/__tests__/gst-compliance.test.ts` (pure tax and numbering rules) and
`backend/src/__tests__/gst-compliance.test.ts` (whole invoice flow). Against the current code, 22 of 29 fail. Each
failing test maps to a finding below.

| Scenario | Test result today |
|---|---|
| (a) US customer: fee, product, storage, repacking, carrier | Fails: one mixed E invoice instead of D + E; product cost counted in taxable value; endorsement wording wrong |
| (b) Unregistered Tamil Nadu customer: storage, courier | Fails: storage CGST+SGST (expected IGST), courier IGST (expected CGST+SGST) |
| (c) Registered Karnataka customer: courier | Passes at the tax-engine level, but the customer's GSTIN is never captured (F2.3), so in the live flow they are treated as unregistered |
| (d) Kerala customer: all fees | Passes |
| (e) WELCOMEHOME on case (a) | Fails: no split, GST charged on the pre-discount value |
| (f) UAE customer, hamper to Kochi | Fails: delivery line zero-rated as export, invoice in E series, hamper gets service SAC 998599 |
| (g) Credit notes 9999 to 35999 | 9999 passes; 10000, 10999, 11000, 35999 give the wrong number |
| (h) 31 Mar / 1 Apr 2027 | Number and reset pass; the printed invoice date is the UTC date (2027-03-31 on an invoice numbered 27-28) |

---

## Severity 1: wrong tax or wrong place of supply

### F1.1 Discounts and coupons do not reduce the taxable value; GST is charged on the gross
- **Where:** `shared/src/pricing.ts:153-177` (`taxRule` runs before `discountRule`; `DEFAULT_RULES` order), `backend/src/services/invoices.ts:29-33` (offer and credit added as separate `DISCOUNT` lines), `shared/src/gst.ts:498-541` (quoted tax shared over the pre-discount amounts; `DISCOUNT` is `NOT_TAXED`).
- **What is wrong:** the quotation's GST line is worked out on the fees before any discount, and a checkout offer (`WELCOMEHOME`, `SP-2026-12`) or RootsLocker Credit only reduces the amount payable. The invoice shows the discount as a separate untaxed line, so CGST/SGST/IGST stay at 18% of the gross. The rules say taxable value is net of the discount. The coupon is also not apportioned across lines (or across a domestic and an export invoice).
- **Example:** Kerala customer, storage ₹1,000 and a ₹100 discount. Invoice: taxable ₹900 in total, but CGST ₹90 + SGST ₹90 (should be ₹81 + ₹81). The customer over-pays ₹18 of GST.
- **Fix:** apply discounts before tax. Apportion a whole-order coupon over the eligible fee lines by value (largest-remainder rounding so the parts add up exactly to the coupon), deduct each share from its line, then compute tax per line on the net value. Re-price the GST at checkout when an offer or credit is applied, so the payable amount includes the corrected tax. Never let `PRODUCT` / `PRICE_ADJUSTMENT` (pure agent) take a share (today an admin can add `PRODUCT` to an offer's charges: `shared/src/benefits/offers.ts:18`). Whether RootsLocker Credit is a discount or a payment method needs the CA; today it is treated as a discount.
- **Tests:** shared "rule 6", backend "(e)".

### F1.2 Domestic courier for an unregistered customer in another state is charged IGST
- **Where:** `shared/src/gst.ts:295` (`DOMESTIC_COURIER: 'CUSTOMER'`).
- **What is wrong:** the rules say CARRIER and DOMESTIC_COURIER for an unregistered Indian customer are CGST+SGST (goods handed over in Kerala), IGST only if registered. `DOMESTIC_COURIER` follows the customer's state instead, so it is IGST for any other-state customer. (`CARRIER` follows the right rule at line 473.)
- **Example:** unregistered customer in Tamil Nadu, domestic courier ₹150: invoice shows IGST ₹27, POS 33-Tamil Nadu. Expected CGST ₹13.50 + SGST ₹13.50, POS 32-Kerala.
- **Fix:** map `DOMESTIC_COURIER` to the `CARRIER` place rule, and make the map configurable (see F1.4).
- **Test:** shared "(b) domestic courier".

### F1.3 Storage, repacking and other hub services for another-state customer are CGST+SGST (pending CA)
- **Where:** `shared/src/gst.ts:282-299` (`PLACE_RULE_OF`: `STORAGE`, `RECEIVING`, `REPACKING`, `FRAGILE_PROTECTION`, `GIFT_PREPARATION`, `OTHER` are `'SUPPLIER'`, i.e. always Kerala).
- **What is wrong:** the `SUPPLIER` rule is right for customers abroad (s.13(3)(a)), but it is also applied to Indian customers in another state, where the proposed rule is IGST at the customer's state. This is exactly the "CGST+SGST on storage or repacking for an other-state customer" the rules ask to flag. It is a compile-time constant, so it cannot follow the CA's answer without a code change.
- **Example:** unregistered customer in Tamil Nadu, storage ₹200: CGST ₹18 + SGST ₹18, POS 32-Kerala. Proposed: IGST ₹36, POS 33-Tamil Nadu.
- **Fix:** split the place rule by customer location (abroad / Kerala / other state, registered or not) and load it from GST settings with the current proposal as the default.
- **Test:** shared "(b) storage".

### F1.4 Pending treatments are hard-coded, not configuration
- **Where:** `shared/src/gst.ts:282-299` (`PLACE_RULE_OF`), `shared/src/gst.ts:405-432` (`chargeKindOf`), `shared/src/gst.ts:303-318` (`DEFAULT_SAC_BY_KIND`).
- **What is wrong:** of the pending items, only SAC codes (`sacByKind`, `backend/src/services/config.ts:112`) and the on/off switches (`applyTo`) are configurable. FORWARDING and SHIPPING_HANDLING treatment (pending CA, `gst.ts:284-285`), other-state storage/repacking (F1.3) and domestic courier (F1.2) need code changes to move.
- **Fix:** add a `placeRuleByKind` (or per-kind, per-customer-location treatment table) to `GstSettings`, validated in the config schema, with today's proposal as defaults; record on each invoice which rule version was used.

### F1.5 Concierge errand/advice tasks for a customer abroad are taxed in Kerala instead of exported
- **Where:** `shared/src/gst.ts:298` (`OTHER: 'SUPPLIER'`), `shared/src/gst.ts:430-431` (anything unrecognised falls into `OTHER`), `shared/src/pricing.ts:145` (all `otherCharges` are `OTHER`).
- **What is wrong:** there is no CONCIERGE kind. A concierge task is an `OTHER` line and is always CGST+SGST, whether it is an errand/advice (export for a customer abroad) or a task on goods (Kerala). Cancellation fees, delayed collection and any new charge also land in `OTHER` silently, with SAC 998599 and Kerala tax.
- **Example:** US customer, "Concierge: advice on buying a saree" ₹500: CGST ₹45 + SGST ₹45. Expected zero-rated export.
- **Fix:** add charge kinds `CONCIERGE_SERVICE` (customer location), `CONCIERGE_ON_GOODS` (supplier), `DELAYED_COLLECTION` (as storage, SAC 996729) and `CANCELLATION` (carries the underlying kind and its SAC). Make the admin pick the kind on every `otherCharges` line instead of inferring it from wording, and refuse to issue an invoice with an unclassified line.
- **Test:** shared "rule 3".

### F1.6 Hamper delivery fee for a customer abroad is zero-rated, and the invoice goes in the export series
- **Where:** `shared/src/gifts.ts:14-17` (delivery is a `DOMESTIC_SHIPPING` line), `shared/src/gst.ts:295` (`DOMESTIC_COURIER` follows the customer, not the delivery address), `shared/src/gst.ts:574` (any export line makes the invoice series E).
- **What is wrong:** a hamper ordered from abroad and delivered in India is a domestic sale. The hamper line is correctly CGST+SGST (it follows `deliveryTo`), but the delivery charge is treated as an export, so GST on it is not paid and the whole invoice becomes an E-series export invoice.
- **Example:** UAE customer, hamper ₹2,500 + delivery ₹150 to Kochi: hamper CGST+SGST, delivery "Zero-rated export", invoice RL/26-27/E/…. Expected: domestic D invoice, both lines CGST+SGST, POS 32-Kerala.
- **Fix:** on goods orders, have the delivery line follow the `GOODS` place rule (delivery address), or fold it into the goods value as part of a composite supply (CA to confirm).
- **Test:** shared "(f)".

### F1.7 An Indian customer whose state cannot be read is charged IGST with no valid place of supply
- **Where:** `shared/src/gst.ts:457-460` (unknown state = IGST), `shared/src/gst.ts:494` ("India (state not known)"), `backend/src/services/profile.ts:117` (billing `region` is free text, may be empty), `backend/src/services/signup.ts:38-47` (sign-up collects country, not state).
- **What is wrong:** state comes only from parsing the free-text billing region (`stateCodeFromName`). A typo or blank region for a Kerala customer gives IGST, and the invoice's place of supply is "India (state not known)", which is not a valid state name and code.
- **Example:** customer in Kochi whose billing region is "Kerela": all fees at IGST, POS "India (state not known)".
- **Fix:** collect the state as a code from a dropdown at sign-up and on Indian billing addresses (required when country is IN), and refuse to issue an invoice without a valid state code.

### F1.8 GST depends on the admin adding a tax line to each quotation
- **Where:** `shared/src/pricing.ts:50` and `153-158` (`taxes` is optional, per quotation, and can be a fixed `amountInr`), `shared/src/gst.ts:542-546` (no tax line: GST is carved out of the amounts).
- **What is wrong:** if a quotation is sent without a tax line, the invoice treats the fees as GST-inclusive and carves 18/118 out of them (the business absorbs the tax and the taxable value is understated relative to the price list). A fixed `amountInr` tax can be any number. A single rate is applied to the sum of taxable lines, not per line.
- **Example:** Kerala customer, storage ₹1,000 quoted without a tax line: invoice shows taxable ₹847.46 + CGST ₹76.27 + SGST ₹76.27.
- **Fix:** compute GST automatically, per line, from the GST settings for every quotation (no manual tax lines), and show it on the quotation before payment.
- **Status:** fixed (Dec 2026): `taxRule` in `shared/src/pricing.ts` adds the line when none is given; the quotation builder has no tax rate field.

---

## Severity 2: invalid invoice data

### F2.1 Orders with both domestic-taxable and export lines produce one mixed invoice
- **Where:** `backend/src/services/invoices.ts:49-113` (one invoice per payment, id = payment id), `shared/src/gst.ts:563-575` (`supply: 'MIXED'`, place of supply "See each line", series E if any line is an export).
- **What is wrong:** the rules require a domestic tax invoice and a separate export invoice under LUT, linked by the order. Today storage and repacking (CGST+SGST) sit on an E-series "export" invoice with invoice-level place of supply "See each line", which is not a valid place of supply.
- **Example:** test (a): one invoice RL/26-27/E/00001 with lines PURE_AGENT, EXPORT, INTRA_STATE, INTRA_STATE, EXPORT.
- **Fix:** group the lines by invoice type (domestic: INTRA/INTER; export: EXPORT plus the pure agent block that belongs with the Personal Shopper fee), issue one invoice per group with its own series and number, both carrying the order number. Key them by `paymentId#D` / `paymentId#E` so re-issue stays idempotent.
- **Tests:** backend "(a)".

### F2.2 Export invoice wording and fields
- **Where:** `backend/src/services/invoices.ts:233` (`EXPORT_WORDING`), `261-262` (title "TAX INVOICE" on export invoices), `301` (country printed as an ISO code).
- **What is wrong:** the endorsement must read "SUPPLY MEANT FOR EXPORT UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX". The code prints "Supply meant for export under LUT without payment of IGST". The title should identify an export invoice. The destination country is shown as "US", not the country name. Place of supply should read "96-Other Countries".
- **Fix:** use the exact endorsement, title "EXPORT INVOICE" for the E series, print the destination country name, and keep the LUT ARN.
- **Test:** backend "(a) endorsement".

### F2.3 Customer GSTIN is never captured or printed
- **Where:** `backend/src/services/tax-context.ts:14` (`customerLocation(country, region)`, no GSTIN), `shared/src/types.ts:597` (invoice customer has no `gstin`).
- **What is wrong:** there is nowhere to record a customer's GSTIN, so registered customers are always treated as unregistered (CARRIER/DOMESTIC_COURIER treatment, rule 3), the invoice lacks the recipient GSTIN (Rule 46), and B2B cannot be reported (F3.4).
- **Example:** registered customer in Karnataka, carrier charge: treated as unregistered, CGST+SGST at Kerala instead of IGST; GSTIN missing from the invoice.
- **Fix:** add an optional, check-digit-validated GSTIN to the billing address, pass it to `customerLocation`, store and print it on the invoice.

### F2.4 Credit note letter rollover is off by one
- **Where:** `shared/src/gst.ts:209-214`.
- **What is wrong:** each letter holds 999 numbers starting at 001 (`perLetter = 10**(width-1) - 1`, `+ 1`), so 10000 = A001 instead of A000, 10999 = B001 instead of A999, 11000 = B002 instead of B000.
- **Fix:** `perLetter = 10 ** (width - 1)` and drop the `+ 1`, so letter = `floor((n - 10000) / 1000)` and digits = `(n - 10000) % 1000`; throw at 36000.
- **Test:** shared "(g)".

### F2.5 Invoice numbers can exceed 16 characters
- **Where:** `shared/src/gst.ts:207` and `216` (`padStart` never truncates or checks), `backend/src/services/config.ts:108` (prefix up to 3 characters).
- **What is wrong:** invoice 100000 in a series is `RL/26-27/D/100000` (17 characters). With a 3-letter prefix the limit is reached at invoice 10000.
- **Fix:** throw (and alert) when the formatted number is longer than 16 characters; consider a 2-character prefix rule or a letter rollover for invoices as for credit notes.
- **Test:** shared "invoice numbers never exceed 16 characters".

### F2.6 The printed invoice date is the UTC date, not the Indian date
- **Where:** `backend/src/services/invoices.ts:279` (`new Date(inv.issuedAt).toISOString().slice(0, 10)`).
- **What is wrong:** the financial year is computed in IST (`gst.ts` `financialYear`), but the date is printed in UTC. Between 00:00 and 05:30 IST the date is the previous day; on 1 April this gives an invoice numbered 27-28 dated 31 March 2027.
- **Example:** invoice issued 1 April 2027, 00:30 IST: number RL/27-28/D/00001, printed date 2027-03-31.
- **Fix:** format the date in Asia/Kolkata.
- **Test:** backend "(h)".

### F2.7 Pure agent reimbursement is mixed into the tax lines and the taxable value
- **Where:** `shared/src/gst.ts:549-561` (it is an ordinary `InvoiceLine`), `575` (`totals.taxable` sums every line, pure agent included), `backend/src/services/invoices.ts:319-339` (printed in the same table).
- **What is wrong:** the rules require a separate non-GST block titled "Pure agent reimbursement (product cost, as per seller invoice)", linked to the seller invoice number, excluded from taxable value, export turnover and GST totals. Today it is a row of the tax table and is added into the "Taxable" total. There is no field for the seller invoice number.
- **Example:** test (a): taxable total ₹13,59,500 includes the ₹8,50,000 product cost; expected ₹4,59,500 (fee + carrier) on the export invoice.
- **Fix:** keep reimbursements in a separate `reimbursements[]` list on the invoice (amount, seller invoice number, payment proof reference), print it as its own block under the tax table, and keep it out of `totals.taxable` and GST totals (add it only to "amount payable"). Store the amount from the seller invoice as entered, without rounding.
- **Tests:** shared "rule 5", backend "(a) export invoice".

### F2.8 CGST and SGST are not each exactly half; line tax is not computed per line
- **Where:** `shared/src/gst.ts:396-401` (SGST takes the odd paisa), `shared/src/gst.ts:532-540` (quoted tax shared by proportion; the rate is back-calculated, so a line can show 17.99% or 18.01%).
- **Example:** storage ₹100.50: tax 1809 paise, CGST 904 / SGST 905.
- **Fix:** compute CGST = round(taxable × 9%) and SGST = round(taxable × 9%) separately per line (total may then be 1810), print the configured rate, and make totals the sum of the lines.
- **Test:** shared "rule 7".

### F2.9 Missing Rule 46 / commercial fields
- **Where:** `backend/src/services/invoices.ts:255-365`, `shared/src/types.ts:583-608`.
- **What is missing:** structured bank details (beneficiary, bank and branch, account number, IFSC, SWIFT/BIC; today only free-text `invoiceNotes`), due date, advance received and balance due, who bears bank charges/duties/destination taxes, cancellation/refund/storage terms, customer state name and code beside the address, recipient GSTIN (F2.3). Invoice currency is implicit (always INR; `charged` is shown only when it differs).
- **Fix:** add these to `GstSettings` / the invoice model and print them; refuse to issue an invoice when the bank block is empty.

### F2.10 Default SAC codes differ from the proposal; goods fall back to a service SAC
- **Where:** `shared/src/gst.ts:303-318`, `482-484`.
- **What is wrong:** defaults are FORWARDING 996799 (proposal 996713), RECEIVING 996799 (996719), REPACKING / FRAGILE_PROTECTION / GIFT_PREPARATION 998540 (998541). They can be overridden in settings, which is fine for a pending mapping, but the shipped defaults should match the proposal. For GOODS with no configured HSN, `sacForKind` falls back to `sacByCode.PRODUCT` or `DEFAULT` (998599, a services SAC), so a hamper never shows blank but shows a wrong code. There is no per-product HSN: one HSN for all goods.
- **Fix:** update the defaults; add `hsn` to the product (hamper) record and pass it on the line; refuse to issue an invoice when a GOODS line has no HSN or a taxable line has a blank SAC.
- **Tests:** shared "rule 4", "(f) HSN".

---

## Severity 3: reporting and reconciliation gaps

### F3.1 Refunds and post-invoice discounts create no credit note
- **Where:** `backend/src/services/payments.ts:440-470` (`createRefund`), `backend/src/services/payments.ts:338-339` (cancelled order: paid and refunded in full), `backend/src/services/receipts.ts:8` (invoices are issued for REFUNDED payments too).
- **What is wrong:** the CN series exists in `formatInvoiceNumber` and `nextSequence`, but nothing issues a credit note. A refund leaves the original invoice's output tax in place; a fully refunded payment still gets a full tax invoice.
- **Fix:** issue a credit note (CN series, linked to the original invoice number and date, with the tax reversed per line) on every refund or later discount.

### F3.2 Issued invoices are edited in place by scripts
- **Where:** `backend/src/scripts/fix-invoice-gstin.ts:89`, `backend/src/scripts/normalize-currency.ts:58`.
- **What is wrong:** the rules say the original invoice is never edited. Both scripts rewrite issued invoices (they are audited, which helps).
- **Fix:** correct by credit note plus a fresh invoice, or keep the issued document immutable and record corrections as separate versioned records.

### F3.3 No advance / receipt voucher handling (pending CA)
- **Where:** `backend/src/services/invoices.ts:49-113` (the invoice is issued at payment, before the service is performed).
- **What is wrong:** there is no receipt voucher and no tracking of tax on advances. Every payment gets a final tax invoice dated on payment, so the invoice date is not tied to the service date and the 30-day rule is never checked.
- **Fix:** once the CA confirms, issue a receipt voucher on prepayment and the tax invoice on completion (or treat the payment-time invoice as final, but record the service date and check the 30-day window).

### F3.4 No GSTR-1 export
- **Where:** none found (`backend/src/services/reports.ts` has no GST outward-supply report).
- **What is wrong:** no export of B2B, B2C (large/small), exports with LUT, credit notes or HSN summary; nothing tags reimbursements for exclusion.
- **Fix:** add an admin GSTR-1 export by month from the invoice records (needs F2.1, F2.3, F2.7 and F3.1 first to give correct data).

### F3.5 Missing reconciliation links and location evidence
- **What is missing:** export invoices have no link to the Razorpay settlement report or the e-FIRA / remittance reference; pure agent lines have no seller invoice number or payment proof; card billing country is not stored; state is not collected at sign-up (F1.7).
- **Fix:** add these references to the invoice and payment records, filled from the Razorpay webhook (card country, settlement id) and staff entry (e-FIRA, seller invoice).

### F3.6 Concurrent issue of the same invoice burns a number
- **Where:** `backend/src/services/invoices.ts:50-51` and `75` (check-then-increment, then a conditional create).
- **What is wrong:** duplicates are prevented (the create fails on the second writer), but the second request has already taken a number, leaving a gap in the series, and that request returns an error. The race is real: the Razorpay webhook and a customer download can both issue.
- **Example:** two simultaneous calls for one payment: one invoice RL/26-27/D/00001, the counter now at 2, the next invoice is 00003.
- **Fix:** reserve the number in the same transaction as the invoice (or take a per-payment lock record first); on a conflict, re-read and return the existing invoice.
- **Test:** backend "numbering under concurrent requests".

---

## Severity 4: code quality that can cause a bug

- **Wording-based charge classification** (`shared/src/gst.ts:405-432`): the kind of a `PACKAGING` or `HANDLING` line is guessed from its label ("gift", "fragile", "shipping"). A relabelled fee silently changes its tax and SAC. Store the `kind` on each quotation line when it is priced.
- **Old-quotation fallback** (`shared/src/gst.ts:520-529`): when quoted tax exists but no line is taxable, the tax is reassigned as IGST to export lines. This hides a quotation error by making an export look like an IGST supply. Better to fail and alert.
- **`placeOfSupplyLabel` for MIXED** (`shared/src/gst.ts:568`): goes away with F2.1.

## What looks right

- Customers abroad: storage, repacking, receiving, fragile protection and gift preparation at CGST+SGST in Kerala; fee, forwarding, shipping handling and carrier zero-rated under LUT (scenario a, line level).
- Kerala customers: every fee at CGST+SGST (scenario d passes).
- Carrier for Indian customers: CGST+SGST unless registered in another state (`gst.ts:473`).
- Hamper goods follow the delivery address (scenario f, hamper line).
- Financial year in IST, separate D/E/CN counters per year, atomic increment, reset on 1 April (scenario h numbering).
- Pure agent amount carries no tax, no SAC, and is not marked up.
- Checkout: quotations show the GST line before approval, and shop/hamper prices include GST, so no tax first appears at payment (rule 10), subject to F1.1 (tax not re-priced after a coupon) and F1.8.
- Foreign-currency payments: invoices are in INR with the charged amount and rate stored (`invoices.ts:102-103`).
