# Phase 5: mobile account, performance, forms, FAQ, receipts, reminders

## What changed

| Area | Change |
| --- | --- |
| Mobile account (under 768 px) | Bottom navigation (Home, Locker, Shipments, Requests, More) replaces the sideways-scrolling tab strip. "More" opens Shopping List, Quotations, Gifts, Payments, Notifications, Support, Help and Profile. 768-1023 px keeps the tab strip; desktop keeps the side menu. |
| Account tables | `DataTable` becomes stacked cards below 768 px: each cell shows its column heading, so Status and "What happens next" are always visible (Shipments, Quotations, Shopping Requests, Support, Gifts). Payments were already cards. |
| Legal and content pages | `/legal/*` is pre-rendered. `frontend/scripts/snapshot-content.mjs` saves the published pages before `next build` (like the shop snapshot) and the page keeps refreshing from the API, so an admin edit still shows without a rebuild. A real deployment fails the build if a page cannot be fetched; local and test builds carry on. |
| FAQ | It was already in the first HTML. It now has seven groups, a search box (live result count), and a link for every question (`#question-slug`; opening a link opens that question). |
| Metadata | Every public page has a title, meta description and canonical link (the redirect pages, cart, sign-in pages and legal pages were missing some). A Playwright test checks all of them and that titles are unique. |
| Account forms | The shared `Input`, `Select`, `Textarea` and `Checkbox` already replace the browser's pop-up with our message under the field (Phase 3), with `aria-invalid` and `aria-describedby`. New tests cover this on the packages and support forms. |
| Expected packages | Courier select, invoice upload (PDF, JPG, PNG, 10 MB, checked before and after upload), "+ Add another package" (up to 10; all or none are saved). Courier and invoice show on the item page. API: `POST /me/packages/bulk`, `POST /me/uploads/invoice`, `GET /me/locker/items/{id}/invoice`. |
| Registration | The country defaults from the browser language (already in place for the six destinations and the EU). New live password checklist (12+ characters, upper, lower, number, symbol) with a strength label. |
| Receipts | `GET /me/payments/{id}/receipt` returns a PDF (company details, payment ID, order, items and services, tax lines, amounts, currency and exchange rate, date, refunds). Built by a small dependency-free writer (`backend/src/lib/pdf.ts`); amounts use currency codes because the PDF standard fonts cannot draw ₹ or ¥. Paid and refunded payments only. |
| Storage reminders | **Only the 7-day reminder existed.** The daily job (09:00 IST) now sends two: 7 days before (the "storage reminder days" setting) and 1 day before ("Free storage ends tomorrow", new template `STORAGE_PERIOD_ENDING_TOMORROW`). Each is recorded once per item and deadline. Locker items within 7 days of the end (or past it) show a warning badge. |

## Open items

- **Courier and invoice for staff:** stored on the item and returned by the admin API, but the admin item screen does not list them yet.
- **Tax lines on receipts** print whatever tax lines the quotation has. If no tax line exists the receipt says "No tax line on this payment". Whether RootsLocker must issue GST invoices (and with what numbering) is a business and accounting decision.
- **Lighthouse** was run against a local static server without compression and with the test-stage `noindex`; the SEO score stays at 66 for that reason only (the `is-crawlable` audit). Home also shows a best-practices dip caused by a 404 for `/favicon.ico` (the site ships only `icon.svg`); a `favicon.ico` in `frontend/public` would remove it. Compare the before/after columns, not the absolute numbers, and re-measure on the dev site.
- `npm ci` reports the lockfile out of sync with the AWS SDK packages on `develop` (existing, not touched here).
