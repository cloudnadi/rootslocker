# Customer benefits: offers and discount codes

Phase 1 of the Customer Benefits Platform: **discount codes and automatic offers**, applied before the customer pays. Later phases add RootsLocker Credit (rewards wallet), referrals and membership tiers on the same foundation.

## What a customer sees

On every screen where a payment is created, the customer sees any automatic offer they qualify for and can enter a discount code:

- **Quotation approval** (personal shopping, shipping, international gift hampers): in the *Confirm your approval* box.
- **Shop cart**, before *Place order*.
- **Gift hamper delivered within India**, in the order summary.

The box shows the offer, the discount and the amount to pay. The server works out the amount; the screen only displays it. When the customer confirms, the server checks the code and the discount again. If either changed, nothing is written and the customer is asked to review the total (`409 OFFER_CHANGED`).

If an offer brings the amount to **zero**, the order is marked paid at once with no payment gateway (payment provider `BENEFITS`). Razorpay cannot take a zero amount.

## Rules

- **One offer per order.** When the customer's code and an automatic offer both apply, the customer gets the **larger discount**; on a tie the code wins.
- **What an offer applies to.** By default only RootsLocker's own fees: service fee, handling, packaging (forwarding, consolidation, repacking) and storage. Product value and carrier charges are passed on to sellers and carriers, so an offer covers them only when the admin ticks them. For a Shop campaign, tick *Product price* and limit the offer to *Shop orders*: Shop products are RootsLocker's own sales.
- **Staff discounts come first.** A discount the team put on a quotation is shared across all charges in proportion, and the offer works on what is left of its charges.
- **Never more than the charges.** A fixed amount is capped at the eligible charges; a percentage can also have a maximum.
- **Limits hold under load.** Total uses, uses per customer and the campaign budget are enforced in the same database write that places the order. If two customers race for the last use, one write fails its condition and is re-checked against the new counts.
- **First order only** means the customer has no paid order yet.
- **Dates are days in India.** An offer starts at 00:00 IST on its start date and ends at 23:59:59 IST on its end date.

## Life of an offer use

| Step | Order's offer | Offer usage |
| --- | --- | --- |
| Customer confirms (quotation approved, Shop or gift order placed) | `RESERVED` | `reserved +1`, discount added to `reservedDiscountInr` |
| Payment succeeds (Razorpay confirmation or webhook, or finance records it) | `REDEEMED` | moved from reserved to `redeemed` |
| Unpaid gift order cancelled | `RELEASED` | `reserved −1`; the customer can use the code again |

Settling is idempotent: the browser confirmation and the webhook can both arrive, and the use is counted once.

An unpaid order keeps its reserved use and its discount: the customer can pay it later at the price they were shown. Orders are not cancelled automatically when they are left unpaid.

## Invoices and receipts

The offer appears as a discount line (for example *Offer WELCOMEHOME*, −₹170) on the order, the receipt and the GST invoice, so the invoice always adds up to what was paid. On the invoice it is a negative line taxed like the charges it reduces: zero-rated for exports, or with GST taken out at the rate configured for discounts (default rate if none) for customers in India. Ask your tax adviser to confirm the treatment.

## Admin → Offers & codes

Create, edit and pause offers. Each offer has:

| Setting | Notes |
| --- | --- |
| Name, description | Name is for staff; the description is shown to the customer when the offer applies |
| Code | 4 to 20 letters, digits or hyphens; not case-sensitive; unique across all offers. Leave empty for an automatic-only offer |
| Apply automatically | No code needed; applies to everyone who qualifies |
| Discount | Percentage off (with an optional maximum) or a fixed amount off. 100% off one kind of charge makes it free (e.g. free delivery within India) |
| Charges | Which quotation lines it applies to (default: RootsLocker fees) |
| Order types | Personal shopping, international shipping, Shop orders, gift hampers (none = all) |
| Dates, minimum order total, customer countries | All optional |
| Total uses, uses per customer, campaign budget | Uses awaiting payment count towards the limits |
| First paid order only | |
| Influencer or partner | For reports |

The list shows uses (paid, and awaiting payment) and the discount given. Changes apply to new orders only. Every change is in the audit log.

**Permissions:** `offers:read` (Super Admin, Finance, Content Manager, Support) and `offers:manage` (Super Admin, Content Manager).

**Launch:** create the **WELCOMEHOME** offer in each environment (local development seeds a sample: 10% off fees on a first order, up to ₹500, also automatic).

## Design

The benefits engine is a **module inside the backend**, behind one front door, not a separate service. Checkout must write the order, the payment record and the offer use together or not at all; in one codebase that is one DynamoDB transaction.

| Part | Location |
| --- | --- |
| Calculation core (pure, tested) | `shared/src/benefits/` — eligibility, eligible charges, discount, choosing the offer |
| Front door | `backend/src/benefits/index.ts` — `previewOffer`, `placeOrderWithOffer`, `withOffer`, `commitOffer`, `releaseOffer`, admin functions |
| Storage | `backend/src/benefits/repository.ts` — used only by the module |
| Checkout | `quotations.ts` (approve), `payments.ts` (Shop orders, zero-amount payments, commit on paid), `gifts.ts` (local gifts, release on cancel) |
| Preview endpoint | `services/checkout-preview.ts` → `POST /me/checkout/preview` |

Storage (single table, see [database.md](database.md)):

| PK | SK | What |
| --- | --- | --- |
| `OFFER#<id>` | `META` | The offer and its usage counters (optimistic version) |
| `OFFER#<id>` | `CLAIM#<userId>#<slot>` | One per use by a customer, so per-customer limits hold under races |
| `OFFERCODE#<CODE>` | `LOOKUP` | Finds an offer by code; keeps codes unique |

`placeOrderWithOffer` evaluates the offer, then writes checkout's own items (the approved quotation, the order, a gift) together with the offer's new usage counters and the customer's claim in one transaction, retrying up to three times if a condition fails.

## Not in Phase 1

- Changing the code on an order after it is confirmed (the customer can cancel a gift order and order again).
- Releasing uses held by orders that are never paid (needs a decision on how long an unpaid order is held).
- Giving a use back after a refund.
- Free services that are not a price line (e.g. extra storage days), and credit to a wallet: these come with RootsLocker Credit and membership.
