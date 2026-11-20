# Phase 3 (account): select → request flow, verified in a browser

Run against the **local seed data only** (in-memory API, simulated sign-in, nothing paid): the customer Aiko Menon has three items
ready to ship (saree, lamp, towels), one parcel being checked in (books) and one expected package (kurta). Every step was done at
**1324 px** and **390 px** wide with no horizontal scroll on any page. The flow stops at the shipping request: it creates a shipment
awaiting a quotation; no quotation is approved and no payment is made.

| Step | What happens | 1324 px | 390 px |
| --- | --- | --- | --- |
| 0 | Dashboard before: "Ready to ship" count | [image](phase3-account-screenshots/1324-0-dashboard.png) | [image](phase3-account-screenshots/390-0-dashboard.png) |
| 1 | Shipments → **Request shipping** opens `/account/locker/?ship=1`: hint shown, "Ready to ship (3)" focused. Ready items are separate from "In progress" (books, expected kurta). | [image](phase3-account-screenshots/1324-1-locker-ready.png) | [image](phase3-account-screenshots/390-1-locker-ready.png) |
| 2 | Tick the three items (or **Select all (3)**). The sticky bar reads "Ship 3 items · 2.80 kg · consolidation fee ₹299" (the fee is the plan fee from the pricing config) with **Request shipping quote**. | [image](phase3-account-screenshots/1324-2-selected.png) | [image](phase3-account-screenshots/390-2-selected.png) |
| 3 | The request step: selected items and their warnings, destination address from the address book, speed, repack, insurance interest, notes. | [image](phase3-account-screenshots/1324-3-request-step.png) | [image](phase3-account-screenshots/390-3-request-step.png) |
| 4 | Choices made: Express, repack, insurance interest, warnings acknowledged. | [image](phase3-account-screenshots/1324-4-choices.png) | [image](phase3-account-screenshots/390-4-choices.png) |
| 5 | Request sent: the shipment page shows "Your choices: Express (faster) · Repack requested · Insurance interest". | [image](phase3-account-screenshots/1324-5-shipment-created.png) | [image](phase3-account-screenshots/390-5-shipment-created.png) |
| 6 | The locker afterwards: "Ready to ship (0)" shows the empty state; the three items are under "In progress" with their shipment's status and a link to it, and no storage date. | [image](phase3-account-screenshots/1324-6-locker-after.png) | [image](phase3-account-screenshots/390-6-locker-after.png) |
| 7 | Item page: breadcrumb, short reference with the long ID secondary, the shipment and its status, "No photos for this parcel yet" (a received parcel), next step from the shipment. | [image](phase3-account-screenshots/1324-7-item-page.png) | [image](phase3-account-screenshots/390-7-item-page.png) |
| 8 | Dashboard after: "Ready to ship 0", "N in progress". | [image](phase3-account-screenshots/1324-8-dashboard-after.png) | [image](phase3-account-screenshots/390-8-dashboard-after.png) |

Reproduce: `npm run dev`, open `/dev-login/`, sign in as Aiko Menon. The same flow is covered by `tests/e2e/locker-ship.spec.ts`, and the whole
item lifecycle by `tests/integration/lifecycle.test.ts`.
