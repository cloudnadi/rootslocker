# Phase 6: GST invoices, courier master data, new logo

## What changed

| Area | Change |
| --- | --- |
| GST invoices | A tax invoice is issued once per paid payment (`backend/src/services/invoices.ts`), numbered `RL/26-27/000042` (sequential per financial year, 16 characters at most), stored unchanged, and downloadable as a PDF by the customer (`GET /me/payments/{id}/invoice`) and by staff (Admin → GST Invoices). It shows the company and customer, GSTIN, place of supply, SAC per line, taxable value, CGST + SGST or IGST (or a zero-rated export under LUT), totals, amount in words, and the amount actually charged in the customer's currency with the exchange rate. |
| GST settings | Admin → Configuration → GST invoices: GSTIN (validated with its check digit), state, prefix, default rate, rate and SAC by line type, export treatment, LUT, footer text. A dashboard warning shows until they are set. |
| Courier master data | Admin → Couriers: add, rename, order, switch off, optional tracking page. The package form reads the list; items store the code and show the name, with a "Track on …" link when the courier has a tracking page. Stored in the platform configuration (versioned and audited). |
| Logo and favicon | The supplied logo replaces the earlier gold key: header, footer, account and admin, the favicon (`icon.svg` and a new `favicon.ico`), app icons, the share image, the web manifest icon, and the logo on receipts and invoices. The page did not link its icon before (browsers asked for `/favicon.ico` and got a 404); it does now. |

## Decisions to confirm with your tax adviser

These are defaults chosen so the feature works; none of them is tax advice.

1. **Tax-inclusive by default.** When a quotation has no tax line, the invoice treats the amount the customer paid as including GST and takes the tax out. The alternative is to add GST to quotations (the quotation builder already supports tax lines); the invoice then uses that tax. Which one you want changes your margin.
2. **Exports of services** are shown as zero-rated under a Letter of Undertaking (the option can be switched off, then IGST is shown). Whether shopping and forwarding services qualify as exports, and how the goods you buy for customers are treated, is for your adviser.
3. **SAC codes:** 998599 (other support services) for fees and 996812 (courier services) for shipping are suggestions.
4. **Indian customers** are placed by the state of their delivery address (CGST + SGST in your state, IGST elsewhere, IGST when the state is unknown). There is no field for a customer's own GSTIN yet, so every invoice is a business-to-consumer invoice.
5. **Refunds** do not generate credit notes yet.
6. **Gift hampers and store orders** (goods) use the same engine with the same SAC defaults; goods would normally need HSN codes and their own rates.

## Notes

- Without a valid GSTIN and state code nothing is issued and the payment is unaffected; the invoice is issued when the customer next asks for it once the settings are saved.
- The local test data carries a made-up GSTIN (`32AAAAA0000A1ZB`) so invoices can be tried; never use it in production.
- The courier tracking pages are blank by default: no URL was confirmed, so none was guessed.
- Brand: `docs/brand.md` now describes the new logo; the earlier note about waiting for a trademark no longer applies. Check the trademark position before printing it.
