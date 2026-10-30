# Admin guide

The admin portal lives at `/admin/` and uses a **separate** staff sign-in (admin user pool,
MFA required). Menus only show what your role allows; the API enforces the same rules.
Every sensitive action is recorded in the **Audit Log** with your identity and IP address.
Passwords are managed by Cognito — administrators can never see customer passwords.

## Roles

| Permission | Super Admin | Operations | Shopping Agent | Finance | Content Manager | Support |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| Dashboard | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| View customers | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Suspend customers / notes | ✓ | | | | | |
| Lockers & packages (view) | ✓ | ✓ | ✓ | | | ✓ |
| Receive / update packages | ✓ | ✓ | | | | |
| Shopping requests (view) | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Shopping requests (update) | ✓ | | ✓ | | | |
| Create/send quotations | ✓ | ✓ | ✓ | | | |
| "Can I ship this?" rules & search log | ✓ | ✓ | | | ✓ | |
| Shipments (view) | ✓ | ✓ | | ✓ | | ✓ |
| Shipments (update) | ✓ | ✓ | | | | |
| Payments (view) | ✓ | | | ✓ | | ✓ |
| Record payments | ✓ | | | ✓ | | |
| Refunds | ✓ | | | ✓ | | |
| Support (reply, notes, status) | ✓ | | | | | ✓ |
| Products & categories | ✓ | | | | ✓ | |
| Content pages | ✓ | | | | ✓ | |
| Configuration (view) | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Configuration (edit) | ✓ | | | | | |
| Audit log | ✓ | | | ✓ | | |

Never give every employee Super Admin.

## Daily operations

### Brand assets
The approved logo master is `docs/brand/rootslocker-logo-source.png`; vector versions for print, stickers and social media are in `frontend/public/brand/` (dark background, and dark/light transparent variants).

### Receiving packages
1. **Receive package** → scan/type the locker ID (e.g. `ROOTS-001234`) → *Find locker*.
2. Match an *expected package* if the customer registered one, or enter the personal-shopper request ID.
3. Enter weight (grams), dimensions, condition, shelf location. `Not yet inspected` puts it in *Inspection pending*.
4. On the item page upload photos (exterior, opened, product, invoice). The customer is notified.
5. After inspection set status **Stored**, confirm **shipping eligibility** and restriction flags.
   Use *Request customer clarification* to ask the customer something — they see it on the item.

### Personal shopping
`Submitted → Reviewing → (Price verification) → quotation sent → customer approves → Finance records payment → Purchase in progress → record supplier & price per item → Purchased → receive package (with request ID) → Received → Completed`.
You cannot start purchasing before payment is recorded.

### Quotations
The builder previews totals with the live fee configuration. Amounts are entered in ₹; the
customer sees their currency using the configured exchange rate, which is **locked** into the
quotation. Customers must explicitly approve; if they request changes, create a new quotation —
the old one is superseded automatically.

### Shipments
`Consolidation requested → Preparing → quotation → Payment pending → Paid → Packed (packed weight & dimensions required) → Label created (carrier & tracking required) → Picked up → In transit → Customs → Out for delivery → Delivered`.
Each change adds a timeline event and notifies the customer at key milestones. Add
informational tracking events (e.g. "Arrived at Narita hub") without changing status.

### Shop products and search engines
A product you publish is live in the shop straight away. Its own search-engine-friendly page
(`/shop/<slug>/`) is created at the next website build: run **Actions → Publish shop pages** in
GitHub after adding or changing products (or wait for the next deploy). Details:
[website](website.md#shop-product-pages).

### Gift hampers
**Products:** create a product with *Type = Gift hamper*, fill in *What's inside* (one item per line,
`Kaju Katli | 100 g`), occasions, and whether it can be delivered within India and/or abroad.
For abroad, set restriction flags, eligibility and verified destination countries as for any food product.

**Within India:** the customer pays hamper + the configured delivery fee at checkout. After Finance
records the payment the order appears under **Gift Orders → Paid**: Preparing → Packed (tick the
packing list, print the greeting card) → Dispatched (carrier + tracking required) → Delivered.

**Abroad:** the order arrives as *Awaiting quotation*. Confirm the hamper may enter the destination,
then create a quotation on the gift order (hamper price + international shipping; the rate-card
estimate is pre-filled). The customer approves and pays; then prepare and dispatch as above.

If *Hide prices* is set, never put prices or invoices in the parcel. Gift delivery fee, lead time,
typical delivery days and maximum message length are in Configuration.

### Payments (MVP manual provider)
Customers receive instructions to pay; Finance verifies funds, then **Record → Paid** with the
bank/provider reference. Refunds (full or partial) are recorded with a reason.

### Staff (Super Admin only)
Invite team members, choose their roles, disable accounts and email new temporary passwords.
- **Invite:** enter name, work email and at least one role. Cognito emails a temporary password
  (valid 3 days); at first sign-in the person sets a password and an authenticator app.
- **Roles** take effect at the person's next sign-in.
- **Disable** signs the person out everywhere and blocks sign-in. An already-issued session token
  can remain valid for up to an hour. Disable rather than delete, so the audit log keeps naming them.
- **Email new temporary password** re-sends an invitation that never arrived, or resets a
  forgotten password (the authenticator app stays enrolled).
- Safeguards: you cannot disable yourself or remove your own Super Admin role, and the last
  active Super Admin cannot be demoted or disabled.
- Every change is recorded in the audit log (`staff.invited`, `staff.roles_changed`,
  `staff.disabled`, `staff.enabled`, `staff.invite_resent`, `staff.password_reset`).
- Until SES is enabled for Cognito (`cognito_email_via_ses`), Cognito sends invitations itself
  and is limited to about 50 emails a day.

### Configuration
**Exchange rates** update automatically every day at 09:00 IST from the European Central Bank's
reference rates (via Frankfurter; AED is derived from its official USD peg of 3.6725). Each market
rate is lowered by the **margin** (default 2 %) so converted prices cover card/bank conversion costs.
A currency that moves more than the **hold** threshold (default 5 %) in one update is not applied —
it is logged and e-mailed to the team alert recipients for review. "Update rates now" runs it
immediately (even when the daily update is off). Every change is versioned and audited; manual
edits are recorded as the source. Quotations keep the rate they were issued with.

Website fees and service availability shown on Plans & Pricing and the shipping calculator come from
here too (see [website](website.md)): Personal Shopper % and minimum, forwarding & consolidation fee per
outbound shipment, concierge and gift-packaging "from" prices, the shipping handling fee (% and minimum),
service availability flags and whether the storage policy is confirmed. Website quote requests arrive in
**Support** as "Shipping quote request" tickets; set **Website enquiry e-mails → Team alert recipients** so
the team is e-mailed about each new quote request and contact message (reply goes straight to the customer).

Supported destination countries (launch destinations by default: Japan, United States, United Kingdom, Canada, Australia, UAE and the 27 EU countries; the calculator's destination list follows this), fees, storage period, exchange rates, supported countries/currencies, carriers & rate cards,
country restriction rules, notification templates, business & legal details (legal name,
registered address, grievance officer, jurisdiction — shown on the legal pages) and the warehouse address. Changes are
versioned; if someone else saved first you'll be asked to reload.

### Content
Edit legal pages, FAQ and banners with a live preview. Supported formatting: `## headings`,
`- lists`, `**bold**`, `[links](https://…)`. Unpublished pages are hidden from the site.

Legal pages start from **built-in drafts** (marked "Built-in draft") that the website shows until you
save your own version; while your version is unpublished, the draft stays live. Placeholders such as
`{{freeStorageDays}}`, `{{storageFeePerDay}}`, `{{handlingFee}}`, `{{personalShoppingFeePct}}`,
`{{minimumServiceFee}}`, `{{quotationValidityDays}}`, `{{supportEmail}}`, `{{grievanceOfficerName}}`,
`{{grievanceOfficerEmail}}`, `{{legalName}}`, `{{registeredAddress}}` and `{{jurisdiction}}` are filled
from Configuration when a page is shown, so legal pages always match current fees.

## "Can I ship this?" rules

**Admin → Can I Ship rules** holds the export, import and carrier rules, categories, destinations,
EU members, notices and sources behind the public checker, the customer shopping list and the per-item
checks. Customers see ❓ "We'll check this for you" until a rule is verified. Work through the
**To verify** tab (low confidence first) and [RULES_TO_REVIEW.md](../RULES_TO_REVIEW.md); use the
**Review queue** for ❓ shopping-list items customers have asked us to buy. On a shopping request or
locker item, use **Confirm result** or **Override…** before buying or shipping. Details: [ship-check.md](ship-check.md).
