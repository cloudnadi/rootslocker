# Customer benefits: offers, discount codes and RootsLocker Credit

The Customer Benefits Platform. Phase 1: **discount codes and automatic offers**, applied before the customer pays. Phase 2: **RootsLocker Credit**, the rewards wallet, and **referrals** (see [RootsLocker Credit](#rootslocker-credit) and [Referrals](#referrals) below). Membership tiers come later on the same foundation.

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
| Customer confirms (quotation approved, Shop or gift order placed) | `RESERVED`, with `holdUntil` | `reserved +1`, discount added to `reservedDiscountInr` |
| Payment succeeds (Razorpay confirmation or webhook, or finance records it) | `REDEEMED` | moved from reserved to `redeemed` |
| Unpaid order cancelled: hold ended, customer changed the code, gift cancelled, staff reopened the quotation | `RELEASED` | `reserved −1`; the customer can use the code again |
| Paid order fully refunded (and the offer's *returnOnRefund* is on, the default) | `RETURNED` | `redeemed −1`; the per-customer claim is removed, so the customer can use the code again |

Settling is idempotent: the browser confirmation and the webhook can both arrive, and the use is counted once. A `RETURNED` offer still shows on the order's receipt and invoice: the order was paid at the discounted price.

### Holds on unpaid orders

An unpaid order keeps its offer for **48 hours** (`offerHoldHours`, Admin → Configuration), or until its quotation's validity ends if that is sooner. The customer sees the time on the quotation page. When the hold ends, an hourly job (`releaseExpiredOfferHolds`, scheduled-jobs Lambda) cancels the order and releases the use:

- a quotation order reopens its quotation (shipment, shopping request or gift back to awaiting approval). Its validity is **not** renewed: an expired quotation asks the customer for a new one;
- a gift order delivered within India, or a Shop order, is cancelled;
- any payment still open at the gateway is closed (FAILED) first, and the customer is notified.

Orders awaiting a **bank transfer** (MANUAL payment pending) are left alone: the money may be on its way, and finance records or fails the payment. An authorised or paid order is never touched.

If a customer completes an online payment on an order that was already cancelled (the Razorpay window was still open), the payment is recorded and **refunded in full automatically**, and the customer told. A bank transfer recorded on a cancelled order stays PAID and the alert addresses are e-mailed, so finance can refund it or contact the customer.

### Changing the code after approval

Until anything is paid or a payment is being processed, the quotation page offers **Change discount code** (`POST /me/orders/{id}/change-offer`). It cancels the unpaid order, releases its offer use and reopens the quotation, so the customer approves again with another code, or one they forgot. Customers paying by bank transfer are warned not to use it if they have already sent the money. Gift orders delivered within India can already be cancelled and placed again; Shop orders are placed again from the cart.

## Personal single-use codes

An offer with *personal codes* on can have batches of single-use codes generated in Admin → Offers & codes → **Codes**: a prefix plus eight random characters that can't be mistaken for each other when typed (`COMEBACK-7KQ2M9XA`). Each code works once, for one customer, and can't leak onto coupon sites like a public code. They are for win-back, apology and partner campaigns; download a batch as CSV to send.

- A code is `AVAILABLE`, then `RESERVED` by an unpaid order, then `REDEEMED` when it is paid. Releasing the order makes it `AVAILABLE` again; a full refund does too when the offer's *returnOnRefund* is on.
- The code is taken in the same transaction as the order, with a version condition, so two customers can never both use it.
- The offer's other rules still apply (dates, charges, order types, limits, budget, first order).
- An offer can use personal codes only (no public code, not automatic). Turning personal codes off stops its codes working.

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
| Personal single-use codes | Codes are generated from the offer's **Codes** panel |
| Give the use back on a full refund | On by default; turn off for codes that must stay spent |

The list shows uses (paid, and awaiting payment) and the discount given. Changes apply to new orders only. Every change is in the audit log.

**Permissions:** `offers:read` (Super Admin, Finance, Content Manager, Support) and `offers:manage` (Super Admin, Content Manager).

**Launch:** create the **WELCOMEHOME** offer in each environment (local development seeds a sample: 10% off fees on a first order, up to ₹500, also automatic).

## Welcome offer

A gesture for customers who signed up but have not placed a shopping request, shipping request, gift order or Shop order yet. Each gets a **personal single-use code** (`WELCOME-7KQ2M9XA`) for their first order, sent in a short series of reminders. Settings are in **Admin → Welcome offer** (stored in the configuration as `welcomeOffer`, so no deployment is needed):

| Setting | Default |
| --- | --- |
| Switched on | **Off**: nothing is sent until an admin turns it on |
| Discount | 25% off RootsLocker fees, up to ₹500 (percentage or fixed amount; any charges can be ticked) |
| Code works for | 30 days from the first reminder, to the end of that day in India |
| Reminder days after sign-up | 2, 7, 14 (up to 5). The first carries the code, the last says it is the last reminder |
| Who gets it | Every customer with email notifications on, or only those who ticked offers and news |

- **New customers** are picked up by the daily job (`welcomeOffers`, scheduled-jobs Lambda, 09:00 IST) once they reach the first reminder day. If they are picked up late, missed reminders are skipped, never sent together.
- **Customers who signed up earlier**: *Check who would get it* lists them; *Send now* emails the first reminder straight away (100 per press) and the rest follow at the same gaps (5 and 12 days later with the defaults).
- **It stops** as soon as the customer places any request or order, uses the code, is suspended, or follows *Stop welcome offer emails* in the email footer (a signed link, no sign-in; `/offers/stop/`). The code itself keeps working until it expires.
- **Channels**: a branded email (replies go to support), an in-app notification, and any extra channel registered in `notifications.ts` that the customer opted in to. There is no WhatsApp Business API sender yet, so the admin page gives each customer a **WhatsApp** button that opens a chat with their message and code filled in, for staff to send by hand.
- **The code** belongs to the platform-run *Welcome offer* (`welcome-first-order`, `system: WELCOME`): first paid order only, one use, only for the customer it was sent to (`NOT_YOURS` for anyone else), and refused after its own expiry (`CODE_EXPIRED`). A refunded order does not give the use back. It is applied like any other offer, so the discount is a line on the order, receipt and GST invoice and lowers the taxable value of the charges it covers (see [Invoices and receipts](#invoices-and-receipts)). Changing the discount applies to every unused code from the next daily run or send.

## New Year offer

For every **shopping request created during the offer** (default 25 to 31 December 2026, days in India): the Personal Shopper fee is free, and the handling fee on the shipment that carries its items is 50% off. There is no code. Settings are in **Admin → New Year offer** (stored in the configuration as `newYearOffer`): on/off (**off** by default), first and last day, and the two percentages.

- **What counts is when the request was created**, not when it is paid or shipped. The discounts still apply after the last day, as long as the offer stays switched on: keep it on until those orders have shipped. Requests staff register for a customer count too, and so do requests made during the offer before it was switched on.
- **Two platform-run offers** carry the discounts (`system: NEW_YEAR`): `new-year-shopping` (`SERVICE_FEE` on personal shopping orders) and `new-year-handling` (`HANDLING` on shipping orders: the shipping handling fee, and the receiving fee if staff added one). They behave like any automatic offer: one offer per order, the larger discount wins, and the discount is a line on the order, receipt and GST invoice.
- **Shipments** get the handling discount when at least one item came from a request made during the offer.
- **The email** goes to active customers with email notifications **and** *News and festival offers* on, once per customer and year. *Send to everyone* also includes customers who have not switched news and offers on, for that send only. Customers who unsubscribed or switched offers off (`marketingOptOutAt`, or an earlier change in the audit log) are always left out. New registrations start with *News and festival offers* off: the sign-up form has an unticked “Send me news and festival offers” box, and leaving it unticked is recorded as an opt-out, so *Send to everyone* leaves those customers out too. Customers registered by staff start with offers off and no opt-out recorded; existing customers keep their setting. *Send a test to me* emails the signed-in staff member, *Check who would get it* lists the customers and says how many have not switched offers on or have opted out, *Send now* emails 100 per press. A failed email can be sent again by pressing Send again. It can only be sent while the offer is on and running, and once the registered address is set in Configuration (it is in the footer).
- **Unsubscribe** in the footer (`/offers/unsubscribe/`, a signed link, no sign-in) switches *News and festival offers* off on the customer's profile and records the opt-out.
- Each customer who was sent the email has a **WhatsApp** button with the message filled in, while the offer runs.

## RootsLocker Credit

The rewards wallet, shown to customers in rupees: **1 credit = ₹1**. Credit is earned only. It can't be bought, topped up, withdrawn or transferred, which keeps it a loyalty programme and not a prepaid payment instrument (the accountant and RBI position to confirm before it is switched on in production).

**Switched off by default** (Admin → RootsLocker Credit → *Credit is switched on*). While off, nothing is earned, the checkout shows no credit and the Rewards menu item is hidden. Credit already issued is kept. Turn it on in staging to test; in production only after the accountant and RBI sign-off.

| Rule | Default | Setting |
| --- | --- | --- |
| Earning | 1 credit per ₹20 of eligible fees paid (5% back), in whole rupees | *Rupees of fees per credit earned* |
| Eligible charges | RootsLocker's fees: service fee, handling, packaging, storage | *Charges that earn credit…* |
| Most an order can be paid with credit | 20% of its eligible charges, after any offer | *Most of an order's eligible fees…* |
| Least balance before credit can be used | ₹100 | *Least balance…* |
| Expiry | 12 months (365 days) after the credit becomes available | *Credit expires after (days)* |
| Expiry reminder | 30 days before | *Remind customers before expiry* |
| Manual adjustment without finance | up to ₹2,000 | *Largest manual adjustment…* |

### Earning

Credit is earned on the eligible charges **actually paid**: after the staff discount and any offer, and not counting what was paid with credit. It is recorded as **pending** when the order is paid and becomes **available** when the order completes:

| Order | Completes when |
| --- | --- |
| International shipping | the shipment is delivered |
| Personal shopping | the purchases are received in the locker |
| Gift delivered within India | the gift is delivered |
| Shop order | it is paid |

An order delivered before it is paid becomes complete on payment. A daily job catches any completion that was missed (`catchUpEarnings`).

### Using credit at checkout

The checkout box (quotation approval, Shop cart, gift in India) offers *Use ₹X of my RootsLocker Credit* when the customer has at least the minimum balance; X is the most usable on that order. Credit comes off **after** the offer. The server checks it again on confirm (`409 CREDIT_CHANGED` if it changed). Credit is taken from the lots that **expire soonest**, in the same all-or-nothing write as the order, so two checkouts can never spend the same credit.

| Step | Order's credit | Customer's credit |
| --- | --- | --- |
| Confirmed | `RESERVED` (held 48 hours like a discount) | moved from available to reserved |
| Paid | `REDEEMED` | spent |
| Cancelled unpaid (hold ended, code changed, gift cancelled, staff reopened) | `RELEASED` | back to the same lots; an expired lot comes back with at least 30 days |
| Refunded | `RETURNED` (all) or `REDEEMED` with `returnedInr` (partial) | back in proportion to the refund |

A refund also takes back credit **earned** on the order, in proportion. Earned credit already spent is taken from the customer's other credit, never below zero.

Invoices and receipts show used credit as a *RootsLocker Credit* discount line. Whether it lowers the GST taxable value is for the tax adviser to confirm.

### Expiry, reminders and checks (daily job)

- Credit past its expiry date is expired (`EXPIRED` in the ledger).
- Customers whose credit expires within 30 days get one reminder (`CREDIT_EXPIRING`).
- Each account's cached totals are checked against its lots and repaired if they differ (logged as an error).
- When credit issued this month passes the alert amount (if set), the alert addresses get an e-mail.

### Model

- **Lot**: one grant of credit (an order's earning, a manual addition), with its category (`LOYALTY`, `PROMOTIONAL`, `REFERRAL`, `SERVICE_RECOVERY`), what is left, its status and expiry.
- **Ledger**: immutable movements: `EARNED_PENDING`, `EARNED`, `RESERVED`, `RELEASED`, `REDEEMED`, `RETURNED`, `EXPIRED`, `REVERSED`, `MANUAL_ADJUSTMENT`.
- **Account**: cached totals per customer (available, pending, reserved, issued), changed in the same write as the lots.

### Customer and admin screens

- **Account → Rewards** (shown while credit is on): available, pending and reserved credit, what expires soon, each lot and the history.
- **Admin → RootsLocker Credit**: the settings, credit outstanding by expiry month (the liability), pending and reserved totals, and what was issued, used, given back, expired and taken back each month.
- **Admin → Customers → a customer**: their credit, lots and full ledger, and a manual adjustment (add or remove, service recovery or promotional, with a reason the customer sees). Permissions: `rewards:read` to view, `rewards:adjust` up to the limit, `rewards:adjust_large` above it (finance).

## Referrals

Every customer has a personal code (their first name and three characters, e.g. `PRIYA-7K2`) and a link to share: `/r/?c=PRIYA-7K2`. Referrals need RootsLocker Credit switched on as well, because the referrer is paid in credit. Both are **off by default** (Admin → RootsLocker Credit → Referrals).

| Who | Gets (default) | When |
| --- | --- | --- |
| The referred friend | ₹250 off their first qualifying order | at checkout, automatically |
| The referrer | ₹250 RootsLocker Credit (category `REFERRAL`) | when that order completes (delivered, or purchases received in the locker) |

A **qualifying order** is a paid order with at least ₹1,000 of eligible charges (RootsLocker's fees, before the discount). The friend's discount is a system offer (`referral-welcome`, amount from the referral settings): one offer per order still holds, so if WELCOMEHOME is bigger the customer gets that instead. It shows in Admin → Offers & codes with its usage, but is changed only in the referral settings.

**Entering a code.** The link remembers the code on that device for 30 days; it is applied to the account when the friend signs up or signs in. A friend can also type it on their Rewards page, or in the discount box at their first checkout (the referral is then recorded with the order). Once a customer has a paid order, the referral can't be added or changed.

**Fraud controls**

- No self-referral: refused when the code is the customer's own, or the e-mail address (Gmail dots and `+tags` ignored) or phone number matches the referrer's.
- New customers only: no paid order yet, and referred once.
- At most 20 rewarded referrals per referrer in 12 months; more go to **review**.
- A friend with the same delivery address as the referrer goes to **review**.
- A full refund of the qualifying order takes the referrer's credit back (`REVERSED`), or closes the referral if not yet rewarded (`REJECTED`).
- Staff approve or reject referrals in review on Admin → RootsLocker Credit (`rewards:adjust`).

Statuses: `PENDING` (signed up), `QUALIFIED` (qualifying order paid), `REVIEW`, `REWARDED`, `REJECTED`, `REVERSED`.

Payment cards aren't compared: the card details stay with Razorpay.

## Design

The benefits engine is a **module inside the backend**, behind one front door, not a separate service. Checkout must write the order, the payment record and the offer use together or not at all; in one codebase that is one DynamoDB transaction.

| Part | Location |
| --- | --- |
| Calculation core (pure, tested) | `shared/src/benefits/` — eligibility, eligible charges, discount, choosing the offer |
| Front door | `backend/src/benefits/index.ts` — `previewOffer`, `placeOrderWithOffer`, `withOffer`, `commitOffer`, `releaseOffer`, `returnOffer`, admin functions (incl. personal codes) |
| Storage | `backend/src/benefits/repository.ts` — used only by the module |
| Checkout | `quotations.ts` (approve), `payments.ts` (Shop orders, zero-amount payments, commit on paid), `gifts.ts` (local gifts, release on cancel) |
| Preview endpoint | `services/checkout-preview.ts` → `POST /me/checkout/preview` |
| Holds and changing the code | `services/offer-holds.ts` — `releaseExpiredOfferHolds` (hourly job), `changeOrderOffer`, `closeUnpaidOrder` |
| Credit | `backend/src/benefits/credit.ts` (earning, checkout, settling, expiry, adjustments, reports), `credit-repository.ts` (`REWARDS#<userId>`: `ACCOUNT`, `LOT#…`, `LEDGER#…`), `lifecycle.ts` (`benefitsPaid` / `benefitsReleased` / `benefitsRefunded` settle offer and credit together) |
| Completion | `services/rewards-hooks.ts`, called from shipment delivery, locker receipt, gift delivery and payment |
| Referrals | `backend/src/benefits/referrals.ts`, `referral-repository.ts` (`REFERRAL#<userId>`: `PROFILE`, `REFERRED`; `REFCODE#<CODE>`) |

Storage (single table, see [database.md](database.md)):

| PK | SK | What |
| --- | --- | --- |
| `OFFER#<id>` | `META` | The offer and its usage counters (optimistic version) |
| `OFFER#<id>` | `CLAIM#<userId>#<slot>` | One per use by a customer, so per-customer limits hold under races |
| `OFFERCODE#<CODE>` | `LOOKUP` | Finds an offer by code; keeps codes unique. A personal code is the same item with `kind: PERSONAL`, its status and version (GSI3 `OFFERCODES#<offerId>` lists them) |

`placeOrderWithOffer` evaluates the offer, then writes checkout's own items (the approved quotation, the order, a gift) together with the offer's new usage counters and the customer's claim in one transaction, retrying up to three times if a condition fails.

## Later phases

- Free services that are not a price line (e.g. extra storage days), and offers that issue credit instead of a discount: with membership.
- Whether GST is worked out after the discount (today the quotation's tax line is fixed when it is sent, and the invoice shares it across the lines GST applies to, the discount line included): waiting for the tax adviser.
