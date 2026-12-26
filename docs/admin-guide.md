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
| Edit customer details and addresses (name, phone, WhatsApp number, country, currency, addresses) | ✓ | ✓ | | | | ✓ |
| Register a customer account (temporary password by email) | ✓ | ✓ | | | | ✓ |
| Download customer contacts (CSV) | ✓ | | | | | |
| Suspend customers / notes | ✓ | | | | | |
| Deactivate / reactivate customer accounts | ✓ | ✓ | | | | ✓ |
| Lockers & packages (view) | ✓ | ✓ | ✓ | | | ✓ |
| Receive / update packages | ✓ | ✓ | | | | |
| Shopping requests (view) | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Shopping requests (update) | ✓ | | ✓ | | | |
| Shopping requests (create for a customer) | ✓ | | ✓ | | | ✓ |
| Create/send quotations | ✓ | ✓ | ✓ | | | |
| Shipping calculator (price a parcel, PDF estimate) | ✓ | ✓ | ✓ | ✓ | | ✓ |
| "Can I ship this?" rules & search log | ✓ | ✓ | | | ✓ | |
| Shipments (view) | ✓ | ✓ | | ✓ | | ✓ |
| Shipments (request for a customer) | ✓ | ✓ | | | | |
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
| Offers & codes (view) | ✓ | | | ✓ | ✓ | ✓ |
| Offers & codes (create, edit) | ✓ | | | | ✓ | |

Never give every employee Super Admin.

### Auditor (for your CA)

Give an external accountant or auditor the **Auditor** role, not Finance. It is **view-only**: it cannot create, change, approve, pay or void anything, and it has no access to customer contact details, staff management or operations.

**An auditor can view:** order costs and the costing and margin pages, company overheads with their bills, staff claims, payments and GST invoices, the profit and loss, the audit log, configuration (such as GST settings) and the dashboard.

**Payroll is a separate switch.** An Auditor does **not** see payroll: the profit and loss shows a dash for payroll, total costs and the net result. For an engagement that needs it, also give the account the **Payroll viewer** add-on role (read-only), then remove it afterwards. One account can hold both roles.

**Good practice**
- Create a named account for the person (never share a Finance login: it breaks the audit trail), and disable it when the engagement ends (Staff → Disable).
- Turn on MFA for the account.
- Costing pages show customer names and locker IDs: ask the auditor to treat them as confidential.

To add the roles in a deployed environment, the Cognito groups `AUDITOR` and `PAYROLL_VIEWER` must exist in the admin user pool (the Terraform stack creates them; apply it first).

## Opening the admin portal

When the environment has a hidden admin entry path (`admin_entry_path`, set by whoever deploys), `/admin/` shows "not found" until you have opened the entry link once in that browser:

1. Open `https://<site>/<entry-path>/` (ask a Super Admin for the link; it is not written anywhere public).
2. You are taken to `/admin/` and can sign in as usual (with MFA).
3. The browser remembers it for 180 days. Bookmark the entry link, not `/admin/`. In a new browser, a private window, or after clearing cookies, open the entry link again.

Links in our alert emails (`/admin/...`) work in any browser where you have opened the entry link. Elsewhere they show "not found": open the entry link, then the email link again.

To change the link (for example after someone leaves), change `admin_entry_path` in `TF_VARS` and deploy; the old link stops working at once. Changing it does not sign anyone out of the admin API, and every admin action still needs a signed-in staff account.

## Daily operations

### Brand assets
The logo master is `frontend/public/brand/rootslocker-logo.svg`; mark-only vector versions (navy and white) for print, stickers and social media are in `frontend/public/brand/`.

### Receiving packages
1. **Receive package** → scan/type the locker ID (e.g. `ROOTS-001234`) → *Find locker*.
2. Match an *expected package* if the customer registered one, or enter the personal-shopper request ID.
3. Enter weight (grams), dimensions, condition, shelf location. `Not yet inspected` puts it in *Inspection pending*.
4. On the item page upload photos (exterior, opened, product, invoice). The customer is notified.
5. After inspection set status **Stored**, confirm **shipping eligibility** and restriction flags.
   Use *Request customer clarification* to ask the customer something — they see it on the item.

### Personal shopping
`Submitted → Reviewing → (Price verification) → quotation sent → customer approves → Finance records payment → Purchase in progress → record supplier(s) & amount per item (add a row per supplier) → Purchased → receive package (with request ID) → Received → Completed`.
You cannot start purchasing before payment is recorded.

### Quotations
The builder previews totals with the live fee configuration. Amounts are entered in ₹; the
customer sees their currency using the configured exchange rate, which is **locked** into the
quotation. Customers must explicitly approve; if they request changes, create a new quotation —
the old one is superseded automatically.

Every quotation that was sent can be downloaded as a PDF: **PDF** beside it under **Quotations** or on the customer's
page, or **Download PDF** on the quotation itself. It shows what the customer sees (combined lines, notes, duty estimate)
and its current status, never the staff codes or staff notes. Drafts have no PDF. A cancelled quotation that had been
sent can be downloaded from its own page.

### Shipping calculator
**Admin → Operations → Shipping calculator** (`calculator:use`: Super Admin, Operations, Shopping Agent,
Finance and Support). Enter the destination and the parcel's weight (and dimensions, items, storage days,
fragile items) and every service RootsLocker charges for is listed with its price from Configuration:
international shipping (the website's rate data and each carrier's rate card, or a price a carrier quoted),
shipping handling, forwarding & consolidation, receiving, repacking, fragile protection, gift preparation,
extended storage, Personal Shopper product cost and fee, domestic shipping, local pickup, concierge, insurance
and other charges. Tick or untick each one; the total and GST update as you go. GST follows the same place-of-supply
rules as quotations and invoices: for a customer abroad, hub services carry CGST + SGST and exports are
zero-rated; choose *Customer is billed in → India* (with the state and GSTIN) for a customer in India.
Repacking, gift preparation and concierge are off until ticked. **Pickup** has two parts: the
*pickup carrier charge* (the courier's actual charge, which depends on the location, typed in for each quote) and
the *pickup arrangement fee* (RootsLocker's fee per pickup, from *Configuration → Pickup arrangement fee per
pickup*; ₹0 = none). The same two fields are on the quotation builder. Customers see them as one **Pickup** line
on their quotation and receipt; the GST invoice and finance keep the courier charge (a domestic courier charge)
and the arrangement fee (SAC 996511) apart. Insurance has no configured rate, so enter
the premium agreed with the customer. **Download PDF estimate** makes a branded quote (reference `EST-…`,
valid for the quotation validity days); the figures are worked out again on the server and each PDF is
written to the audit log. Nothing else is saved, and nothing is sent to the customer.

When staff register expected packages for a pickup (*Register expected package for customer*), they can type the
courier's *pickup carrier charge* there. On the shipping quotation for those packages, *Pickups arranged* (one per
pickup reference) and the *pickup carrier charge* are then filled in for you; check and change them as needed.

### Shipments
`Consolidation requested → Preparing → quotation → Payment pending → Paid → Packed (packed weight & dimensions required) → Label created (carrier & tracking required) → Picked up → In transit → Customs → Out for delivery → Delivered`.
Each change adds a timeline event and notifies the customer at key milestones. Add
informational tracking events (e.g. "Arrived at Narita hub") without changing status.

**Shipping label:** once a shipment is **Packed** (and until it is picked up), its page shows
**Print shipping label**. It opens an A4 label with our hub as sender, the customer's address and
phone, the packed weight, the print date, and the shipment, carrier and tracking numbers. Press
**Print label** and, in the print dialog, choose A4 paper with no margins and no headers or footers.
Printing is blocked while the hub address in Admin → Configuration is still the placeholder.

### Shop products and search engines
A product you publish is live in the shop straight away. Its own search-engine-friendly page
(`/shop/<slug>/`) is created at the next website build: run **Actions → Publish shop and Can I ship pages** in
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

**Needs attention** (top of Admin → Payments) lists unpaid orders whose payment could not be
started (for example while the payment provider was down) or whose last attempt failed. For each,
with `payments:write`:

- **Start payment** gives the customer a payment to complete under Payments, and tells them. If the
  provider is still failing, the card says so; check the payment provider settings and try later.
- **Bank transfer** creates a payment with bank-transfer instructions instead (no payment gateway).
  Use it when the customer pays outside the website or the gateway is down; when the money
  arrives, use **Record → Paid** on it. Recording it never moves a shipment or gift backwards: if
  the team already packed or delivered it, it keeps that status.
- **Reopen quotation** (orders from a quotation) cancels the unpaid order and puts the quotation
  back to *Awaiting approval*, with the shipment, shopping request or gift back to where it was
  when the quotation was sent. The customer is told and approves (and pays) again; an expired
  quotation gets the usual validity again. A reason is required and kept in the audit log. It is
  refused while a payment is still pending: if the customer will not complete it, record that
  payment as **Failed** first. It is not offered when the shipment, shopping request or gift has already
  moved on (for example a shipment marked delivered): the card says why; use **Start payment** or
  **Bank transfer** instead.

The same actions are available from a terminal, for an environment where this screen is not
deployed yet. It uses the admin API's configuration, so copy it from that function first
(staging shown; it needs AWS credentials for the environment and `jq`):

```bash
export AWS_REGION=ap-south-1
eval "$(aws lambda get-function-configuration --function-name rootslocker-staging-admin-api \
  --query 'Environment.Variables' --output json | jq -r 'to_entries[] | "export \(.key)=\(.value|@sh)"')"
```

```bash
npm run payments:recover -- --by you@rootslocker.com                       # list the orders that need attention
npm run payments:recover -- --by you@rootslocker.com --order ORD-ABC123 --reopen --reason "Gateway was down"   # dry run
npm run payments:recover -- --by you@rootslocker.com --order ORD-ABC123 --reopen --reason "Gateway was down" --apply
npm run payments:recover -- --by you@rootslocker.com --order ORD-ABC123 --start --apply
npm run payments:recover -- --by you@rootslocker.com --order ORD-ABC123 --start --manual --apply   # bank transfer
```

Nothing changes without `--apply`, which asks you to type the order number. `--by` is recorded in
the audit log. Without `EMAIL_FROM` the customer gets the in-app notification only.

### Staff (Super Admin only)
Invite team members, choose their roles, disable accounts and email new temporary passwords.
- **Invite:** enter name, work email and at least one role. The person gets a RootsLocker-branded
  email with their sign-in email, a temporary password (valid 3 days), their roles, a link to the
  admin portal and the next steps; at first sign-in they set a password and an authenticator app.
  If that email cannot be sent, the account is still created and you see an error: use **Email new
  temporary password** once email works again.
- **Edit** changes a person's name and roles. Roles take effect at the person's next sign-in.
- **My profile** (click your email at the top right): every staff member can change their own
  name there. The email is the sign-in and is changed only by recreating the account.
- **Disable** signs the person out everywhere and blocks sign-in. An already-issued session token
  can remain valid for up to an hour. Disable rather than delete, so the audit log keeps naming them.
- **Email new temporary password** re-sends an invitation that never arrived, or resets a
  forgotten password (the authenticator app stays enrolled).
- Safeguards: you cannot disable yourself or remove your own Super Admin role, and the last
  active Super Admin cannot be demoted or disabled.
- Every change is recorded in the audit log (`staff.invited`, `staff.roles_changed`,
  `staff.disabled`, `staff.enabled`, `staff.invite_resent`, `staff.password_reset`).
- Invitations and temporary passwords are sent by the app through SES. Password-reset codes are
  sent by Cognito; until SES is enabled for Cognito (`cognito_email_via_ses`), Cognito is limited
  to about 50 emails a day.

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

fees, storage period, exchange rates, supported currencies, carriers & rate cards,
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

Verified rules also publish the public "Can I send X to Y?" pages (for example `/can-i-ship-this/ghee-to-uk/`): a
page appears only when every rule it uses is verified. Pages change at the next website build, so after verifying or
editing rules run **Actions → Publish shop and Can I ship pages**. Details:
[ship-check.md](ship-check.md#can-i-send-x-to-y-pages).

## Couriers (master data)

**Admin → Couriers** is the list customers choose from when they register an expected package.

- Add a courier with its name; the code is made from the name and is fixed once saved (items keep it).
- Switch a courier off to hide it from new registrations. Items that already use it keep its name.
- The tracking page is optional. Use `{{tracking}}` where the tracking number goes, for example `https://example.com/track/{{tracking}}`; customers then see a "Track on …" link on the item. The default list has no tracking pages because none have been confirmed.
- Use Up and Down to change the order customers see.

## GST invoices

A GST tax invoice is issued automatically when a payment is marked paid (online, by the payment provider's confirmation, or recorded by finance). It is issued once, numbered in sequence in one of two series restarting each April (`RL/26-27/D/00001` for domestic invoices, `RL/26-27/E/00001` for invoices with a zero-rated export line; invoices issued before December 2026 kept the single series `RL/26-27/000042`), and never edited. Customers download it from **Payments**; staff find every invoice under **Admin → GST Invoices**.

Set it up under **Admin → Configuration → GST invoices**:

1. Enter the company **GSTIN** and its **state of registration**. Until both are set the dashboard warns "GST details are not set" and no invoice can be issued: customers see the invoice button **disabled** with the reason and when to expect it (their receipt works as before), and you get an e-mail (to the enquiry alert addresses, at most one a day) listing the paid payments waiting for an invoice. **The moment you save valid GST details, every waiting invoice is issued** (numbers follow the normal sequence). A daily job (09:00 IST) also retries any invoice that failed for another reason and e-mails you while it is still missing.
2. The **SAC codes by kind of charge** carry the tax adviser's codes (Dec 2026). Enter the hamper **HSN** (the highest-rate item) for *Goods we sell*.
3. Add the **LUT ARN** and any bank details or declaration to print on every invoice.

**Customer address on the invoice.** Always the customer's registered **billing address** (name, address, country and, for India, state). Never a shipping address and never RootsLocker's own address. Customers must add a billing address and a shipping address (in India or abroad) when they sign up; payment is refused until a billing address exists (`BILLING_ADDRESS_REQUIRED`). A customer has one billing address (edit only) and can keep several shipping addresses with one default. For Personal Shopping, sellers deliver to the customer's RootsLocker address, shown on the shopping request pages. Invoices already issued are not changed.

**Place of supply, line by line** (tax adviser's guidance, December 2026). Each invoice line is taxed by what it is and where the customer is (the address on record; for a customer in India, its state). One invoice can carry lines with different treatments, and each line shows its tax status and place of supply. **Admin → Configuration → GST → Place of supply by kind of charge** shows the table below.

| Kind of charge | Treatment | SAC |
|---|---|---|
| Storage; repacking / seller-box removal, fragile protection, gift preparation | Performed in Kerala: always CGST + SGST, also for customers abroad and in other states | 996729; 998540 |
| Forwarding & consolidation, shipping handling fee, Personal Shopper fee | Customer's location: abroad a zero-rated export under LUT, Kerala CGST + SGST, other state IGST | 996799; 996799; 998599 |
| International carrier charge (incl. our mark-up) | Taxable in full: abroad a zero-rated export; a customer in India CGST + SGST (IGST if GST-registered in another state) | 996812 |
| Personal Shopper product cost (and its price difference) | Pure agent reimbursement, outside GST, shown as "Pure agent reimbursement (product cost, as per seller invoice)" | — |
| Shop products and hampers | Sale of goods by delivery address: export of goods, Kerala CGST + SGST, other state IGST | hamper HSN |
| Receiving fee, other charges / concierge | Not in the adviser's memo: taxed in Kerala (CGST + SGST), the choice that never under-charges | 996799; 998599 |
| Domestic courier (seller to our hub) | Not in the adviser's memo: follows the customer's location | 996812 |
| Local pickup by our staff (goods collected in India and brought to the hub) | Pending CA: goods carried within India, so taxed in Kerala for a customer abroad; the customer's location for a customer in India | 996511 (pending CA) |

Delayed collection (storage after the free period) is the same charge as storage: older GST settings that name *DELAYED_COLLECTION* are cleaned up the next time Configuration is saved.

Zero-rated lines print place of supply **96-Other Countries** with the customer's country, and the invoice carries "Supply meant for export under LUT without payment of IGST" and the LUT ARN.

How the amounts are worked out, so the invoice always adds up to what the customer paid:

- **Quotations add GST on top by themselves.** Staff do not enter a tax rate: when a quotation is previewed or created for a customer, a **GST (CGST + SGST)** or **GST (IGST)** line is added from these settings (rates, GST on switches, place-of-supply rules) and the customer's billing state, exactly as the invoice will charge it. Nothing is added until the GSTIN is set. Change a setting and every new quotation follows it; quotations already sent keep their amounts.
- That tax line is the GST on the invoice. An older quotation that charged tax on what is now an export still adds up: that tax is shown as IGST.
- Without a tax line (Shop and hamper prices include GST, and quotations sent before 18 Dec 2026 without a rate), the GST is taken out of each taxed line at the configured rate.
- **Offer discounts and RootsLocker Credit** are shown without GST: the tax was charged on the amounts before them. Whether they should lower the taxable value is still open with the tax adviser.

**GST on switches.** The **GST treatment** (Services only / Total cost) and the **GST on** switches still decide which kinds of charge carry GST for customers in India and for hub services; exports stay zero-rated whatever is ticked. The adviser's guidance means **Total cost** (the carrier charge is taxable) and **Goods we sell** switched on, which are the defaults; check them on each environment, because saved settings keep their old values. Quotations already sent keep the tax line they were sent with.

Payments made before GST was set up can also be issued from a terminal, with a dry run first:

```bash
npm run invoices:backfill
```

```bash
npm run invoices:backfill -- --apply
```

Refunds and credit notes are not generated yet.

### Walk-in quotes and invoices

For a customer who may not have an account (someone at the counter or on the phone), staff send a **quote with a payment link** under **Admin → Finance → Walk-in quotes** (or the button on **GST Invoices**). It covers services within India only: pickup and delivery, shipping within India by courier, packing, and other services.

1. Enter the customer's **name** and **phone** (with +91), and optionally their **e-mail** (needed to e-mail the link and the invoice) and, for a GST-registered business, their **GSTIN**.
2. Enter the **pickup address** and the **delivery address** (India only: state and 6-digit PIN code), and choose which one the customer is **billed at** (the sender's pickup address by default). Its state decides CGST + SGST (Kerala) or IGST (another state). A GSTIN must be registered in that state.
3. Add the **charges**. By default the amounts **include GST**, which is taken out of them; untick the box to add GST on top. The GST is worked out now, exactly as the invoice will show it.
4. Choose how many days the link is **valid** (7 by default, up to 30) and whether to **e-mail** it, then select **Create quote and payment link**. Copy the link, send it on **WhatsApp** (opens a message to the customer's number), or e-mail it again from the list.

The customer opens the link (`/pay/…`), sees the quote with the GST and pays online by card, UPI, net banking or wallet (Razorpay). When the payment is confirmed (by their browser or by Razorpay's webhook, if they close the page), the **GST invoice is issued**, **e-mailed** with the PDF attached when we have their address, and can be **downloaded** from the same page, where they can also have it e-mailed to any address.

If the customer pays **in person** (cash, UPI to our account, card machine, bank transfer), select **Record payment** on the quote: the invoice is issued the same way. An unpaid quote can be **cancelled**; after its last day the link shows as expired. A payment that still arrives for a cancelled or expired quote is recorded and the invoice issued (the money is in); the audit log notes it.

No invoice number is taken until the quote is paid. Each paid quote gets the next number in the domestic series (`RL/26-27/D/…`) with its reference (`WI-7K3M9Q`), never edited or deleted; it also appears under **GST Invoices**, marked *Walk-in*. Operations and Finance can make quotes and record payments (`invoices:create_walk_in`); anyone with `payments:read` can see them. Walk-in payments are not orders, so they are not counted in the dashboard revenue or the profit and loss yet. Online payment needs Razorpay to be live (see [payments](payments.md)); until then the page tells the customer to pay us directly.

## Offers and discount codes

**Admin → Offers & codes** lists every discount code and automatic offer with its uses (paid, and awaiting payment) and the discount given. Use **+ New offer** or **Edit** to set the code, the discount, which charges and order types it covers, dates, limits and budget.

- One offer applies per order; when a customer's code and an automatic offer both qualify, they get the larger discount.
- By default an offer covers RootsLocker's own fees only. Tick *Product price* or *International shipping* only for a campaign meant to cover them (for a Shop campaign, tick *Product price* and *Shop orders*).
- Changes apply to new orders only; pause an offer to stop it.
- **Personal codes:** tick *Personal single-use codes*, save, then press **Codes** on the offer's row. Generate a batch (how many, and a prefix such as COMEBACK → `COMEBACK-7KQ2M9XA`) and download it as a CSV to send one code per customer (win-back, apology, partner gifts). Each code works once; the panel shows how many are unused, on unpaid orders, and used. The offer's other rules (dates, charges, limits, budget) still apply.
- **Refunds:** when a paid order is fully refunded, its use is given back (counts, budget, and a personal code becomes usable again). Untick *Give the use back when a paid order is fully refunded* for codes that must stay spent. A partial refund changes nothing.
- **Unpaid orders:** an order keeps its discount for 48 hours (Admin → Configuration → *Discount hold on unpaid orders*), or until its quotation's validity ends if sooner. Then the order is cancelled, the use released, and the quotation opens again for the customer (who is told). Orders awaiting a bank transfer are left alone. Until they pay, customers can also press *Change discount code* on the quotation to approve again with another code.
- **Late payments:** an online payment that completes on an order already cancelled is refunded automatically and the customer told. A bank transfer recorded on a cancelled order stays as paid and the alert e-mail addresses are told, so finance can refund it or contact the customer.

### RootsLocker Credit

Admin → **RootsLocker Credit**. Customers earn credit on our fees (1 credit = ₹1; ₹20 of fees earns 1 credit by default) and use it on later orders, up to 20% of an order's fees once they have ₹100. Credit expires 12 months after it is added; customers are reminded 30 days before.

- **Switch it on** with *Credit is switched on*. Keep it off in production until the accountant and RBI sign-off. While off, customers see nothing and earn nothing; credit already issued is kept.
- **Outstanding credit** on the same page is the liability: what customers hold, by the month it expires, plus credit pending on orders not yet completed. The table below it shows what was issued, used, given back, expired and taken back each month.
- **A customer's credit** is on their customer page: balance, each grant with its expiry, and the full history. To give credit instead of a cash refund (say, for a delay), choose *Add credit*, kind *From our team*, the amount and a reason the customer will see. Adjustments above ₹2,000 need a finance user.
- **Referrals** are set on the same page: the friend's discount (₹250), the referrer's credit (₹250), the qualifying order (₹1,000 of our fees) and the yearly cap (20). Switch them on only with credit on. The referral list shows every referral; those in review (cap reached, or the friend has the referrer's address) wait for you to approve (the referrer gets their credit) or reject.
- The discount is a line on the customer's receipt and GST invoice.

See [benefits.md](benefits.md) for the full rules.

## Costs, income and margin (internal)

Costs are **staff-only records**: they are never shown to customers, never appear on quotations, invoices or notifications, and a test guards that customer-facing code never reads them.

**Two separate ledgers**
- **Order costs** (Admin → Order costs) are tied to the shopping request, shipment or gift order they were incurred for: goods bought (*Personal shopping*), *Courier fee*, *Courier packing fee*, *Payment gateway fee*, *Other*. The customer comes from the order, so one customer's many requests and shipments each carry their own costs.
- **Company overheads** (Admin → Overheads) are running costs of the business that belong to no single order: packing materials and supplies (tapes, boxes), rent, utilities, software, marketing, professional fees, bank charges, repairs.

**Recording.** On a shopping request, shipment or gift order page, the **Costs and margin** card lists its costs and adds new ones. **Admin → Expenses** records any cost, general or for an order number, and lists them (by date, type, overhead or order).

**Margin.** Income for an order is what the customer paid for it (after offers and credit) once paid; cost is what was recorded against it. **Admin → Costing & margin** (Finance, Super Admin) shows income, cost, margin and margin % for every costed order (worst first) and each customer. The Dashboard shows total costs split into overhead and order costs, and revenue after order costs, for the chosen dates.

**A shipment with its shopping requests.** The shipment page lists the shopping requests whose goods are in it. Its **Costs and margin** card, and the *By shipment* table on **Costing & margin**, add the shipment and those requests into one combined margin (Finance, Super Admin). A paid shipment or request with no cost recorded is flagged. A request split over several shipments is counted in full on each and marked, so do not add those shipments' margins together. The table lists shipments requested in the chosen dates, with all their income and costs whenever they were paid or spent; cancelled shipments are left out. Supplier amounts entered on a shopping request are not costs: record them under *Costs and margin*.

**On a customer's page.** Finance and Super Admin see an *Income, costs and margin* section on the customer page: income from all their paid orders, the costs recorded against their orders, the margin, and a line for each shopping request, shipment and gift order. Paid orders with no cost entered are flagged, so the margin is not read as better than it is. Customers never see it.

**Missing costs.** Income is counted for every paid order, but margin is only true once its costs are entered. The Costing & margin and Profit & loss pages warn when paid orders have no cost recorded, and list them.

**Who.** Operations, Shopping Agents, Support and Finance can record costs (staff see their own entries). Finance and Super Admin (`expenses:view` and `expenses:manage`) see everyone's and the margin figures, and can remove any entry. An auditor (`expenses:view` only) sees them read-only. Recording and removal are audited.

**Overheads in detail.** Each entry records the vendor, bill number, vendor GSTIN (validated), amount paid with GST included, the GST part (for input tax credit), the payment mode (cash, UPI, bank transfer, card) and the date. Attach the bill or receipt (JPEG, PNG, WebP or PDF, up to 10 MB, checked on upload) from the list. Entries are **never deleted**: *Void* one made in error and give a reason; it stays on record, shows as voided, and stops counting. *Download CSV* gives your accountant the filtered list. Operations and Finance can record overheads (they see their own); Finance and Super Admin (`overheads:read`) see everyone's and can void any entry. The Dashboard shows overhead totals, by type, with GST paid.

## Staff claims (travel, fuel and other out-of-pocket spend)

**Admin → Staff claims.** Any staff member submits a claim for money they spent for the business: *Travel*, *Fuel*, *Accommodation*, *Food on duty*, *Phone & data* or *Other*, with the amount, date, what it was for, the distance (travel and fuel) and the bill or ticket. If it was for a customer's order (for example a pickup run), enter the order number: once approved, the claim counts towards that order's cost and margin.

The flow is **Submitted → Approved → Paid**, or **Rejected** (a reason is required, and the claimant sees it). The claimant can withdraw a claim, and add bills, while it still awaits approval.

- **Finance and Super Admin** (`claims:view`, `claims:review`) see everyone's claims, approve or reject them, and mark them paid with the payment mode (cash, UPI, bank transfer) and reference.
- **Nobody can approve, reject or pay their own claim.** A Finance claim needs another approver (for example the Super Admin).
- Everyone else sees only their own claims.
- Every step is audited. The Dashboard shows claims awaiting approval, approved amounts still to be paid, and the cost of approved and paid claims by type for the chosen dates.

## Profile verification with a government ID

**Admin → ID verification** (`identity:review`: Super Admin, Operations and Support). Customers can verify their profile, optionally, by uploading one government photo ID in *Profile & Addresses*: Aadhaar (masked), PAN, passport, driving licence or voter ID. Verification does not gate any order today.

- Open a submission to see the document (links last 2 minutes; *Reload* for fresh ones). **Every opening is recorded in the audit log.** Do not save, screenshot or forward a document.
- Check that the photo is clear with every corner visible, the name matches the profile, the last 4 characters match, the document is in date, and an Aadhaar is masked (first 8 digits hidden). Rejecting an unmasked Aadhaar is correct: we must not keep one.
- **Approve** marks the profile *Verified* (shown on the customer page and to the customer). **Reject** needs a reason, which the customer sees, and the customer can upload another. **Either way the files are deleted straight away**; only the masked record (document type, last 4 characters, name, expiry date, who decided) is kept.
- **Passports and driving licences expire.** The customer enters the expiry date; check it against the document and correct it before approving if needed. An expired document cannot be approved. 30 days before the date the customer is reminded and can upload the renewed document (their profile stays verified while it is checked). The day after, the daily job marks the verification *Expired* and asks the customer for a current document. Aadhaar, PAN and voter ID do not expire.
- The customer cannot change their name while an ID is pending or verified. Change it for them with **Edit details** on the customer page (`customers:edit_profile`) only after checking why; the reason is recorded in the audit log.
- We never hold the full ID number: only the last 4 characters.

## Payroll register (confidential)

**Admin → Payroll** (Super Admin and Finance record it with `payroll:manage`; anyone with `payroll:view` can read it) is a **record of pay for the books, not a payroll calculator**. Work out PF, ESI and tax in your payroll tool or with your accountant, then enter the figures: the staff member, the month, basic salary, allowances (labelled: travel, phone, house rent…), deductions (advances recovered, employee PF/ESI, tax withheld), employer contributions, and how and when it was paid. *Bonus* and separate *Allowance* payments are recorded the same way.

- **Gross** = basic + allowances. **Net pay** = gross − deductions. **Cost to the business** = gross + employer contributions.
- One salary per person per month; to correct it, **void** it (with a reason) and record it again. Entries are never deleted and voided ones stop counting.
- **Nobody can record or void their own pay.** Another approver does it (a Finance person's pay is recorded by the Super Admin).
- Payroll figures appear nowhere else: not on the Dashboard, and not to other roles. *Download CSV* gives your accountant the filtered register.

## Profit & loss

**Admin → Profit & loss** (Super Admin and Finance, `reports:finance`) sets income against every cost recorded: order costs (and so gross margin), costs not linked to an order, company overheads, approved and paid staff claims, and payroll cost, for any period and month by month, with a CSV download.

It is a **management view, not a statutory profit and loss**: costs count on the day they were spent and income on the day the order was created; payroll counts for the months the period touches; GST collected, stock and depreciation are not separated. Use it to run the business and give the CSV to your accountant for the books.

## Month-end close

**Admin → Month-end close** locks a month's books once they are reported, so the figures your accountant holds cannot change underneath them. Everyone with `reports:finance` (Super Admin, Finance and the Auditor) can see which months are closed and what was recorded; **Finance and Super Admin can close** a month; only a **Super Admin can reopen** one.

**What closing does.** From then on, nothing dated in that month can be added, removed, voided or changed in order costs, overheads, staff claims (approving a claim) or payroll. The month's profit and loss is saved with the close, together with who closed it, when and a note.

**Before you can close**
- The month must have **ended**. The current month cannot be closed.
- Every staff claim dated in the month must be **approved or rejected**. Approving after the close would change the month, so pending claims block it.
- If paid orders have **no costs recorded**, the screen warns that the margin is overstated. You can close over it, but you have to tick a box, and the close records how many orders it was.

**Still allowed after a close.** Paying an already-approved claim, rejecting or withdrawing a claim, and attaching a bill or receipt, because none of these changes a figure.

**Income can still drift.** Payments and orders are not locked, so a refund or a late payment can change a closed month's income. The month's page shows a check: *today's figures still match what was closed*, or the lines that differ. If they differ, tell your CA.

**Reopening.** A Super Admin gives a reason; the month is unlocked for corrections and the action is audited (`books.month_reopened`). Correct what is wrong, then close it again. The page shows the month was closed more than once. An Auditor sees the same history.

**Payroll** stays hidden from anyone without the payroll permission: the saved figures and the check show a dash for payroll, total costs and the net result.

## Clearing test data (dev and staging only)

To remove the test locker items and test orders of named test accounts, run a dry run first (it lists what would be deleted and changes nothing):

```bash
npm run test-data:clear -- --user tester@example.com
```

then, once the list is right (it shows the counts and asks you to type the account e-mail to confirm; `--yes` skips the question):

```bash
npm run test-data:clear -- --user tester@example.com --apply
```

It deletes the account's locker items, orders (with their payments and refunds), quotations (including ones that never became an order), shopping requests, shopping-list entries, gift orders, support tickets (with their messages) and notifications. It keeps the account itself, orders with an issued GST invoice (add `--include-invoiced` to delete those too), orders with a shipment in flight and items inside a shipment, and lists each one it kept. Uploaded photos stay in S3. `--only <kind>` (items, orders, quotations, shopping-requests, shopping-list, tickets, gift-orders, notifications; repeatable) limits it. A quotation, request or gift order that a kept order still uses is kept too. If it finds nothing, check that `STAGE` and `TABLE_NAME` point at dev and that `--user` is the account's sign-in e-mail. It refuses to run in production and always needs `--user` or `--guest-email`.

Signed-out submissions (contact, quote and hamper requests) belong to no account. `--guest-email qa@example.com` clears the support tickets sent from that address; `--guest-email 'qa+*@example.com'` also covers every plus-tag of it (qa+quote@…). Nothing broader is accepted. `--skip-missing` warns about a `--user` e-mail that has no account (for example a sign-up never verified) instead of stopping.

**QA audit data on staging:** `scripts/qa-cleanup.sh` runs this for the audit's accounts (qa_shopper1–4 and the qa.auto registrations) and QA mailboxes. Run it without arguments for the dry run, then with `--apply`. Add `--guest-email 'name+*@rootslocker.com'` for any other mailbox you used. It needs staging AWS credentials, refuses production, and leaves the accounts, S3 uploads and the paused QATEST26 offer in place.

## Correcting a wrong weight or shop bill

If RootsLocker's own GSTIN was recorded wrongly, run **Actions → Fix invoice GSTIN → Run workflow** (or `npm run invoices:fix-gstin` with the same AWS settings). It corrects the saved GST settings and the supplier GSTIN on every invoice already issued, leaving numbers and amounts alone, and audits each one. The workflow uses the environment's existing deploy role (OIDC); leave "apply" unticked first to see what it would change, and try staging first.

If a locker item's weight, a shipment's weight or a shop bill was recorded wrongly, `npm run records:fix` corrects it with the admin screens' checks and an audit entry (`script:records-fix:<your e-mail>`). It shows the current value and changes nothing unless you add `--apply`. Use the same AWS settings as the other ops scripts (`STAGE`, `TABLE_NAME`), and try it on staging first.

```bash
npm run records:fix -- --by you@rootslocker.com --locker ROOTS-001234                                           # list the locker's items and their ids
npm run records:fix -- --by you@rootslocker.com --item <locker item id>                                              # show
npm run records:fix -- --by you@rootslocker.com --item <id> --weight-grams 800 --reason "typed 8000" --apply        # item weight
npm run records:fix -- --by you@rootslocker.com --shipment SHP-ABC123 --packed-weight-grams 1200 --reason "…" --apply  # billed weight
npm run records:fix -- --by you@rootslocker.com --request SR-ABC123 --bill-inr 10499.99 --reason "…" --apply        # shop bill
npm run records:fix -- --by you@rootslocker.com --request SR-ABC123                                                   # show lines, notes, purchases
npm run records:fix -- --by you@rootslocker.com --request SR-ABC123 --line 1 --notes-file notes.txt --reason "…" --apply        # a line's notes
npm run records:fix -- --by you@rootslocker.com --request SR-ABC123 --line 1 --supplier "BigBasket" --supplier-ref BB-1 --unit-price-inr 4985 --reason "…" --apply   # its purchase, one supplier (unit price × quantity)
npm run records:fix -- --by you@rootslocker.com --request SR-ABC123 --line 1 --purchase "BigBasket|BB-1|3000" --purchase "Local store||1200.50" --reason "…" --apply   # several suppliers: "Supplier|reference|total ₹" each; replaces the line's purchases
```

- A shipment keeps the weight it was made with, so fixing an item does not change a shipment: fix both. A shipment's weight can only be corrected before the customer is asked to pay; after that, reopen or cancel it, or credit the customer.
- The shop bill keeps the allowed-difference rule (add `--customer-approved` if the customer agreed to more). Once the difference is on an approved shipping quotation it is refused: add a manual credit adjustment or refund the difference.

### Deleting a duplicate shipment request or package

When a shipment request or a locker item was created by mistake (two shipment requests for one order, a package registered twice), a **Super Admin** can delete it from its page: **Delete this shipment request** on the shipment page, **Delete this package** on the locker item page. **Check what would be deleted** shows the items going back to the locker, the tracking events, quotations and notifications that go with it, and, for a package, the other copies that stay. Enter a reason and type the shipment number (or `DELETE` for a package) to confirm. Other roles do not see the panel and the API refuses them (permission `records:delete`). Use **Cancel** for a real request the customer no longer wants.

The same is available from a terminal as `npm run records:delete`, for several records at once. The dry run lists every record it would touch; nothing changes without `--apply`, and then you type `DELETE` to confirm.

```bash
npm run records:delete -- --by you@rootslocker.com --shipment SH-ABC123 --shipment SH-DEF456 --reason "two requests for one order"           # dry run
npm run records:delete -- --by you@rootslocker.com --item <locker item id> --reason "registered twice"                                     # dry run
npm run records:delete -- --by you@rootslocker.com --shipment SH-ABC123 --shipment SH-DEF456 --reason "two requests for one order" --apply
```

- A shipment goes with its tracking events, tracking-number lookup, unapproved quotations and the notifications linking to it. Its items go back to the locker as STORED, ready for a new shipment.
- Refused once money is involved (an order, a payment, an approved quotation, or a status from PAID onwards): cancel or refund in Admin → Shipments instead. Refused for an item inside a shipment that stays.
- Each deleted record is written in full to the audit log (`shipment.deleted`, `locker_item.deleted`). Uploaded photos stay in S3.

### Deleting a cancelled quotation

A **Super Admin** can delete a cancelled quotation (permission `records:delete`): choose **Delete** beside it under **Quotations**, or open it and use **Delete this quotation**. Enter a reason and type the quotation number to confirm. It disappears from the staff list and from the customer's account, along with the notifications linking to it. This cannot be undone, but the full quotation is kept in the audit log (`quotation.deleted`).

- Only a **Cancelled** quotation can be deleted; cancel a draft or sent one first.
- Refused if an order was ever made from it, even an unpaid order that was later cancelled, because that order still refers to the quotation.

## Registering a customer

For someone who contacts us by phone, WhatsApp or in person and has no account yet: **Customers → Register customer** (Super Admin, Operations and Support; permission `customers:register`).

1. Enter the customer's full name, email, phone (with country code), country and currency, as on the customer's own registration form.
2. Submit. The account, profile and locker are created at once, so you can add addresses and create requests for the customer straight away.
3. The customer receives one welcome email with their locker ID and a **temporary password**. Staff never see the password, and it is not stored or audited. It works for 3 days. At their first sign-in the customer must choose their own password.

The customer page shows **Registered by staff** with who registered the account and when. If the temporary password expired or the email was lost, use **Send new temporary password** there; the earlier one stops working. This works only until the customer has chosen their own password; after that they use *Forgot password* on the sign-in page. An email that already has an account is refused (search for it instead). If the email could not be sent, the account is kept and you can send a new temporary password a few minutes later.

The audit log has `customer.registered_by_staff` and `customer.temporary_password_sent` entries.

## Deactivating and reactivating a customer account

Deactivation switches an account off without deleting anything. Customers can do it themselves (**Profile & Addresses → Deactivate account**), and staff can do it from the customer page with **Deactivate account** (Super Admin, Operations and Support; permission `customers:deactivate`).

What happens:

- The customer can no longer sign in (the Cognito account is disabled and every session is signed out). The customer API refuses a deactivated account on every route.
- The locker becomes **Closed**: *Receive package* refuses parcels for it, and staff cannot register expected packages for the customer.
- Profile, addresses, history, payments and RootsLocker Credit are kept. Credit keeps its normal expiry dates.
- The customer gets an email (whoever deactivated it). The staff reason is only in the audit log.

**Open work.** A customer cannot deactivate their own account while anything is open: a shipment not yet delivered or cancelled, a package expected at or held in the locker, an order awaiting payment, paid or being fulfilled, a shopping request in progress, or a gift order in progress. They see the list with links. Staff see the same list and may still deactivate after ticking that they will see the open items finished or cancelled; the records stay as they are.

**Suspend vs deactivate.** *Suspend* (Super Admin) keeps sign-in but blocks changes; *Deactivate* stops sign-in altogether. A deactivated account can only be brought back with **Reactivate account**.

**Reactivating** (same permission, reason required) switches sign-in back on, reopens the locker and emails the customer, who signs in with their old password (or *Forgot password*). Customers cannot reactivate themselves; they contact support.

The audit log has `customer.deactivated` (with who did it, the reason and the open items at the time) and `customer.account_reactivated`.

## Creating a shopping request for a customer

For customers who contact us by WhatsApp, e-mail, phone or social media: **Shopping Requests → Create request for customer** (Super Admin, Shopping Agent, Support).

1. Search by name, e-mail, phone number or locker ID and select the customer. Only existing, active accounts can be selected. If the customer has no account yet, register one first (see [Registering a customer](#registering-a-customer)).
2. Fill in the items exactly as a customer would (several items allowed; reference images go in the customer's own storage area). Tick *Notify customer* to send the existing e-mail and in-app notification with the reference number and a link.
3. Submit. The request gets the normal `SR-` number and starts as *Submitted*; you are taken to its page, which shows *Created via / by / for*. Customers see the request normally, without those details.

Each request records `requestSource` (`customer_portal`, `admin_created` or `customer_support`; Support-only staff default to `customer_support`), the staff member, and the time; the audit log has a `shopping_request.created_on_behalf` entry. A form submitted twice (double click, retry) creates one request.

## Requesting a shipment for a customer

For customers who ask us by WhatsApp, e-mail or phone to ship what is in their locker: **Shipments → Request shipment for customer** (Super Admin and Operations).

1. Search by name, e-mail, phone number or locker ID and select the customer (existing, active accounts only).
2. Tick the items to ship. Only items **stored** in that customer's locker are listed. Choose one of the customer's **own saved shipping addresses** (the default is preselected); staff cannot type a new address here, so a customer without one must add it in their account first.
3. Set the speed to quote, insurance interest and notes. *Preview estimate* shows the weight and the cheapest carrier price. If the checker or the country rules raise warnings, you must tick that you have checked them; items that cannot be shipped to the country are refused, exactly as for the customer. Tick *Notify customer* to send the usual "shipment created" e-mail and in-app notice (off by default).
4. Submit. The shipment gets the normal `SH-` number and starts as *Consolidation requested*, and you are taken to its page, which shows *Requested via / by*. It then follows the normal process: you build the quotation, and the customer approves and pays it. Customers see the shipment normally, without the staff details.

Each shipment records `requestSource` (`admin_created`), the staff member and the time; the audit log has a `shipment.created_on_behalf` entry. A form submitted twice (double click, retry) creates one shipment.
