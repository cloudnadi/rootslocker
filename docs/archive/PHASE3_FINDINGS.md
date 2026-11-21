# Phase 3 findings

Branch `fix/phase-3-account-polish`. Scope chosen: header and account polish, form validation, item and
shipment statuses, and the "Can I ship this?" checker and its rule data. For each area: what was found,
what this branch changes, and what is left for a decision.

## 1. Header and account

**Found.** The public header was static: `(public)/layout.tsx` has no `AuthProvider`, so `SiteHeader` always showed
"Sign in" and "Create free locker", even to a signed-in customer (desktop and the mobile menu).

**Changed.** `lib/auth/useCustomerSession.ts` reads the stored customer session in the browser (the site is a
static export, so it cannot be known earlier). Signed in: "My account" and "Sign out" replace "Sign in" and "Create free
locker" (desktop and mobile menu); "Get a Quote" stays. While the session is being read the header keeps its space
(invisible), so nothing jumps. Another tab signing in or out is picked up. Tests: `tests/e2e/phase3.spec.ts`.

**Left.** `/login/` and `/register/` do not redirect a signed-in customer to the account. The admin header is separate and unchanged.

## 2. Form validation

**Found.** Public forms (quote request, calculator, hamper request) showed styled inline errors; the Contact form and
every account, sign-in, register, onboarding and admin form used the browser's native pop-up bubbles, in the
browser's language and style, with no consistent focus. 35 files contain forms, 30 of them with `required` fields.

**Changed.** The shared `Input`, `Select`, `Textarea` and `Checkbox` now turn a failed browser check into our own
message under the field (`common.fieldErrors.*`: required, email, number, minimum/maximum, length, pattern), set
`aria-invalid` and `aria-describedby`, move focus to the first invalid field, and clear the message when the person edits
it. A message passed in as `error` (server or custom rules) still wins, so the public forms are unchanged. This covers every
form built from these components without touching each one.

**Left.** The admin file-upload input (`admin/ship-check`) is a raw `<input type="file">` and keeps the native bubble.
Wording of per-form custom rules (for example postcode formats) is still per form.

## 3. Item and shipment statuses

**Found.** A locker item and its shipment each have their own status, linked only by `LockerItem.shipmentId` and
`Shipment.itemIds`, and kept in step by `services/shipments.ts` (for example shipment `PACKED` sets items to `PACKED`).
The item page showed the item's status but never said which shipment it belongs to or what state that shipment is in;
both enums reuse the labels "Consolidation requested" and "Packed". The item status line for `INSPECTION_PENDING` said
"We are inspecting and photographing your item", at odds with the agreed photo policy.

**Changed.** The locker item page now has a "Shipment" row: the shipment number (a link) and its status badge, with
"This item moves with its shipment." The `INSPECTION_PENDING` line now reads "We are photographing your parcel and adding it
to your locker." Test: the critical-path spec checks the row after the shipment is requested ("Consolidation requested")
and after delivery ("Delivered").

**Left.** The two enums still share two labels. Separate labels (for example "Waiting for quotation" on the item) would
need your wording.

## 4. "Can I ship this?" checker and rule data

**Found (no code change; this is data).** `rootslocker_seed_rules.json` holds 120 rules and **none is verified**.
Because an unverified rule counts as "needs review", **every result for every product currently reads "We'll check this for you"**,
whatever the product. Also:
- 57 category and launch-destination combinations (JP, US, GB, CA, AU, AE, EU) have no import rule, and show "We don't have a customs rule for this category and country yet".
- 21 of 24 categories have no India export rule.
- 64 of 120 rules have `low` research confidence; `wildlife_products` has no HS prefixes (see `RULES_TO_REVIEW.md`).
- The 5 carrier rules (batteries, perfume, pickles, ghee, prescription medicines) are the ones that most affect everyday parcels.

**Left.** Verifying a rule means checking it against its official source, which only someone accountable for the
legal content can do (Admin → Can I Ship rules, or a corrected seed imported with Merge). A sensible order is: the 5 carrier
rules, then the import rules for the categories customers ask about most (food, cosmetics, electronics, medicines, books),
for the 7 launch destinations. Until then the checker works as designed but cannot give a definite answer.
