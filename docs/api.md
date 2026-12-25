# API reference

Base URL: `https://api.<domain>` (local: `http://localhost:4000`). JSON only
(`content-type: application/json`, max 256 KB). Authenticated calls send
`Authorization: Bearer <Cognito ID token>`.

**Errors** — `{ "error": { "code", "message", "details?" } }` with codes `BAD_REQUEST` (400, field
`details`), `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404 — also used for records
owned by someone else), `CONFLICT` / `INVALID_TRANSITION` / `QUOTATION_CHANGED` (409),
`PAYLOAD_TOO_LARGE` (413), `INTERNAL_ERROR` (500, no internals leaked).
**Pagination** — list endpoints accept `limit` (≤100) and `cursor`, and return `nextCursor`.
**Money** — `{ "amount": <integer minor units>, "currency": "JPY" }`; INR fields ending in `Inr` are paise.

## Public (no authentication; WAF rate-limited)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/public/health` | Liveness |
| GET | `/public/config` | Public fees, supported currencies, exchange rates, enabled carriers, country metadata |
| GET | `/public/content/{slug}?locale=` | Published CMS page (legal pages, FAQ, banners) |
| GET | `/public/products?category=&collection=&country=&kind=HAMPER&occasion=` | Published products with availability and restriction check for `country` |
| GET | `/public/products/{slug}?country=` | Product detail |
| GET | `/public/categories` | Categories and collections |
| POST | `/public/webhooks/razorpay` | Razorpay webhook (`payment.captured`, `order.paid`, `payment.failed`). Authenticated by `X-Razorpay-Signature` (HMAC of the raw body), not a token. See [payments](payments.md) |
| POST | `/public/quote-requests` | Shipping calculator "Request a Confirmed Quote" → validated, stored as a `SHIPPING_QUOTE` ticket (honeypot `website`). See [website](website.md) |
| POST | `/public/contact` | `{name,email,subject,message}` → guest support ticket (honeypot field `website`) |
| POST | `/public/track` | `{shipmentNumber,postalCode}` → public shipment progress (status, milestones, customer-visible events, carrier tracking link). Both must match; no personal data returned. 20 lookups per IP per 10 min |
| POST | `/public/walk-in-quotes/{id}` · `/checkout` · `/confirm` · `/invoice` · `/email-invoice` | A walk-in quote's payment page. Every call sends `{token}` from the link (never in the URL): the quote (no token, masked e-mail) · open Razorpay checkout (one order per quote, reused) · verify the signed Razorpay result, then the invoice is issued and e-mailed · the invoice PDF once paid · e-mail the invoice to `{email}` (5 per IP per 10 min). A wrong token answers 404; 60 calls per IP per 10 min. Razorpay's webhook also pays a quote (order notes `walkin:<id>`) |
| POST | `/public/welcome-offer/opt-out` | `{u, t}` from the signed "Stop welcome offer emails" link → stops the customer's welcome-offer reminders (their code keeps working). 20 per IP per 10 min |
| POST | `/public/marketing/unsubscribe` | `{u, t}` from the signed "Unsubscribe" link in offer emails → switches news and offers off on the customer's profile. 20 per IP per 10 min |
| POST | `/public/gift-quote` | `{productId,quantity,mode:LOCAL|INTERNATIONAL,country?}` → local price breakdown, or hamper total + shipping estimate + restriction check (international is always quoted) |
| POST | `/public/shipping-estimate` | `{weightGrams,country}` → indicative carrier estimates (empty = quote on request) |
| GET | `/public/ship-check/options` | Countries (EU members by name), categories, WhatsApp number |
| POST | `/public/ship-check/classify` | `{query, destination, quantity?}` → `OK` (category, HS code, alternatives, result) · `NEED_PRODUCT_NAME` · `UNAVAILABLE`. 20 per 10 min per IP + WAF; see [ship-check](ship-check.md) |
| POST | `/public/ship-check/check` | `{hsCode?, category?, destination, quantity?, productLabel?}` → result for a picked code or category (rules only, no AI) |

## Customer (Lambda authorizer, customer pool; send the Cognito **access** token as Bearer)

Every call is scoped to the caller's `sub`. Mutations additionally require an `ACTIVE` profile.

| Method | Path | Description |
| --- | --- | --- |
| POST | `/auth/profile` | Idempotently create profile + locker `{fullName,phone?,country,preferredCurrency,preferredLanguage?}` |
| GET / PATCH | `/me` | Profile (`needsProfile` when not created) / update profile & notification preferences |
| GET | `/me/dashboard` | Locker summary, request/shipment/payment counts, actions required, recent notifications |
| GET | `/me/deactivation` | What deactivating would leave open (shipments, packages, orders, shopping requests, gift orders) and the credit that stays |
| POST | `/me/deactivate` — `{confirm: "DEACTIVATE", reason?}`. 409 `ACCOUNT_HAS_OPEN_ITEMS` while anything is open; 400 if suspended. Switches off sign-in, closes the locker, emails the customer. Once deactivated, **every** customer route answers 403 `ACCOUNT_DEACTIVATED` | |
| GET / POST | `/me/addresses` | List / create (postal code validated per country). One `BILLING` address per customer; many `SHIPPING` addresses, the first is the default |
| PATCH / DELETE | `/me/addresses/{id}` | Update / delete. The billing address can be edited but not deleted or changed to another type; deleting the default shipping address makes the next one the default |
| GET | `/me/locker` | Locker ID, India locker address, summary (items, weight, storage days, fees) |
| GET | `/me/locker/items?status=` | Items (internal notes and shelf location stripped) + next action + restriction check |
| GET | `/me/locker/items/{id}` · `/photos` · `/invoice` | Item detail · short-lived pre-signed photo URLs · short-lived link to the invoice the customer attached |
| POST | `/me/packages` | Register one expected package `{seller,orderNumber?,trackingNumber?,courier?,invoiceKey?,expectedDeliveryDate?,productDescription,estimatedValue?,packageCount}` |
| POST | `/me/packages/bulk` | Register 1–10 expected packages at once `{packages:[…as above], acknowledgeShipCheck?}`; all or none are created |
| POST | `/me/uploads/invoice` | `{contentType,contentLength}` → pre-signed PUT for a purchase invoice (PDF, JPG or PNG, up to 10 MB); pass the returned `key` as `invoiceKey` |
| POST | `/me/packages/{id}/cancel` | Cancel an expected package (not one staff registered for a pickup: the customer contacts support instead) |
| POST | `/me/uploads/reference-image` | `{contentType,contentLength}` → pre-signed PUT for a reference image |
| GET / POST | `/me/shopping-requests` | List / submit (1–20 items) |
| GET | `/me/shopping-requests/{id}` | Detail with non-draft quotations and reference images |
| POST | `/me/shopping-requests/{id}/cancel` | Cancel before purchase |
| GET | `/me/quotations` · `/{id}` | Quotations (drafts never shown; expired computed). An approved quotation's detail includes `payment`: `{orderId, orderNumber, orderStatus, latest?: {id, paymentId, status, failureReason, amount}}` |
| POST | `/me/quotations/{id}/approve` | `{confirm:true, acceptTerms:true, expectedTotal, expectedCurrency, offerCode?, expectedDiscountInr?}` → order + payment. The best offer that applies is taken off; 400 `OFFER_NOT_APPLICABLE` for a code that does not apply, 409 `OFFER_CHANGED` if the discount differs from `expectedDiscountInr` |
| POST | `/me/quotations/{id}/request-changes` | `{message}` |
| GET / POST | `/me/payments` | List / restart payment for an unpaid order `{orderId}`: returns the open payment if there is one, restarts a payment that never started in place, else starts a new one. A payment the provider could not start comes back `FAILED` with `failureReason` |
| GET | `/me/payments/{id}/invoice` | GST tax invoice PDF for a paid payment: `{filename, contentType, invoiceNumber, contentBase64}`. Issued on first request if it was not issued at payment time; 409 `GST_NOT_CONFIGURED` until the company's GST details are set |
| GET | `/me/payments/{id}/receipt` | PDF receipt for a paid or refunded payment: `{filename, contentType, contentBase64}` (404 for pending or failed payments) |
| POST | `/me/payments/{id}/razorpay/confirm` | `{razorpay_order_id, razorpay_payment_id, razorpay_signature}` from Razorpay Checkout → verified server-side, marks the payment paid |
| GET | `/me/orders` | Orders |
| POST | `/me/store-orders` | Store checkout `{items:[{productId,quantity}], acknowledgeWarnings, confirm:true, offerCode?, expectedDiscountInr?}` (offers as for quotation approval) |
| GET | `/me/referrals` | The customer's referral code and link path, the amounts, counts of friends invited / rewarded / waiting, who referred them, and whether they can still enter a code (`enabled` false while referrals are off) |
| POST | `/me/referrals` | `{code}`: records who referred the customer. 400 when referrals are off, the code is unknown or their own, they were already referred, or they already have a paid order |
| GET | `/me/rewards` | RootsLocker Credit: available, pending, reserved, expiring soon, lots, history and rules (`enabled` false while credit is switched off) |
| POST | `/me/orders/{id}/change-offer` | Cancels the customer's unpaid order and reopens its quotation, so they can approve again with a different discount code → `{quotationId}`. Only for orders from a quotation; 400 once anything is paid or a payment is being processed. Any open payment on the order is closed (FAILED) and the offer use released |
| POST | `/me/checkout/preview` | `{context:{type:'QUOTATION',quotationId} \| {type:'STORE_ORDER',items} \| {type:'GIFT',productId,quantity}, code?}` → `{totalInr, discountInr, payableInr, applied?, codeStatus?}`: the offer that would apply (code or automatic). Nothing is reserved |
| POST | `/me/shipping-estimate` | `{itemIds, country?}` → weight, dimensions, fees, carrier estimates, restrictions |
| GET · PUT | `/me/ship-check/destination` | `{destination?, suggested?}` · PUT `{country}` saves it and re-checks the shopping list |
| POST | `/me/ship-check/classify?context=shopping\|package` · `/me/ship-check/check` | As the public endpoints, for the customer's own destination (100 per hour) |
| GET | `/me/shopping-list` | Destination, countries, categories, notices, items (with results) and summary |
| POST · PATCH · DELETE | `/me/shopping-list/items` · `/me/shopping-list/items/{id}` | Add (checked in the background) · change quantity, notes or `categoryOverride` · remove |
| POST | `/me/shopping-list/check-all` · `/me/shopping-list/request` | Re-check every item · `{itemIds, acknowledgeNotShippable?, customerNotes?}` → shopping request (409 `SHIP_CHECK_CONFIRM` for ❌ items not acknowledged) |
| POST | `/me/consolidations` | `{itemIds, addressId, repack, notes?, acknowledgeWarnings}` → shipment (or `requiresAcknowledgement`) |
| GET | `/me/shipments` · `/{id}` | Shipments · detail with items, events, milestone timeline, carrier tracking URL |
| GET / POST | `/me/gift-orders` | List / create a gift order `{productId,quantity,mode,recipient,occasion?,giftMessage?,senderName,hidePrices,preferredDeliveryDate?,specialInstructions?,acknowledgeWarnings,confirm:true,expectedTotalInr?,offerCode?,expectedDiscountInr?}` — LOCAL returns order + payment (offers as for quotation approval; an order an offer makes free is paid at once); INTERNATIONAL returns `QUOTATION_PENDING` (no payment) |
| GET | `/me/identity` | Profile verification with a government ID: the latest submission `{verification}` (status, document type, masked number, rejection reason) or `null`, `verifiedWith` (the earlier document while a renewal is checked) and `canRenew` (within 30 days of expiry). Never returns storage keys |
| POST | `/me/identity/uploads` | `{contentType, contentLength}` → pre-signed PUT under `customers/identity/<userId>/` (409 while a submission is pending, or the profile is verified and not within 30 days of expiry) |
| POST | `/me/identity` | `{documentType: AADHAAR\|PAN\|PASSPORT\|DRIVING_LICENCE\|VOTER_ID, issuingCountry, nameOnDocument, documentNumber, files: [{key, side: FRONT\|BACK}], expiresOn?, consent: true}` → `PENDING`. `expiresOn` (YYYY-MM-DD, in the future) is required for a passport or driving licence. The number is format-checked and only its last 4 characters are stored (Aadhaar: only the last 4 digits are accepted). Files are magic-number checked; one submission at a time |
| POST | `/me/identity/withdraw` | Withdraws a pending submission; its files are deleted |
| POST | `/me/uploads/verify` | `{key}` — after the browser's PUT to an upload URL: checks the file's real first bytes (JPEG, PNG, WebP, PDF) and size. A file that is not what it claims is **deleted** and answered `400 UPLOAD_REJECTED`; unknown key → 404. Shopping requests only accept reference images that pass this check |
| POST | `/me/gift-orders/custom-request` | Signed-in custom hamper request `{occasion,budget?:{amount,currency},hamperName?,recipient,preferredDeliveryDate,details?,giftMessage?,senderName,consent:true}` → gift order in status `REQUESTED` (shown in My gifts; no payment). The team is e-mailed like a contact message and the customer gets an acknowledgement |
| GET | `/me/gift-orders/{id}` | Detail with quotations and next action |
| POST | `/me/gift-orders/{id}/cancel` | Cancel before payment |
| POST | `/me/orders/{id}/cancel` | Cancel an unpaid order that has no quotation (Shop order); closes its payment, releases offer and credit |
| GET | `/me/notifications` | In-app notifications |
| POST | `/me/notifications/{id}/read` · `/read-all` | Mark read |
| GET / POST | `/me/support/tickets` | List / create `{category,subject,message,relatedEntity?}` |
| GET | `/me/support/tickets/{id}` | Thread (internal notes excluded) |
| POST | `/me/support/tickets/{id}/messages` | Reply |

## Admin (Lambda authorizer, admin pool, + per-route permission)

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/admin/me` | any admin role |
| GET · PATCH | `/admin/me/profile` — your own `{id, email, name, roles}`; PATCH `{name}` changes your display name (audited as `staff.name_changed`). Email and roles are not changed here | any admin role |
| PATCH | `/admin/staff/{id}` — `{name}` for another staff member | `staff:manage` |
| GET | `/admin/dashboard?from=&to=` | `dashboard:read` |
| GET | `/admin/customers?q=` · `/admin/customers/{id}` | `customers:read` |
| GET | `/admin/customers/export` — `{count, csv}`: every customer's contact details in Brevo's import columns (`CONTACT ID,EMAIL,FIRSTNAME,LASTNAME,SMS,LANDLINE_NUMBER,WHATSAPP`; fields we do not hold are empty), without deactivated accounts. Audited as `customer.contacts_exported` | `customers:export` (Super Admin) |
| POST | `/admin/customers` — register an account for a customer `{email, fullName, phone, country, preferredCurrency, preferredLanguage?}`; creates the customer-pool account with a temporary password (never returned), the profile (with `registeredByStaff`) and the locker, and emails the welcome with the sign-in details. 409 if the email has an account; 502 `EMAIL_FAILED` if the email could not be sent (the account stays). Audited as `customer.registered_by_staff` | `customers:register` |
| POST | `/admin/customers/{id}/temporary-password` — email a new temporary password while the customer has not signed in yet (400 once they chose their own password, or if suspended). Audited as `customer.temporary_password_sent` | `customers:register` |
| GET | `/admin/customers/{id}/deactivation` — open items and credit, for the confirmation | `customers:deactivate` |
| POST | `/admin/customers/{id}/deactivate` — `{reason, acknowledgeOpenItems?}`; 409 `ACCOUNT_HAS_OPEN_ITEMS` unless acknowledged. Audited as `customer.deactivated` | `customers:deactivate` |
| POST | `/admin/customers/{id}/reactivate-account` — `{reason}`; sign-in back on, locker open, customer emailed. Audited as `customer.account_reactivated` | `customers:deactivate` |
| GET | `/admin/identity-verifications?status=&customerId=` | `identity:review` — the queue, without document links; `pendingCount` |
| GET | `/admin/identity-verifications/{id}` | `identity:review` — with 2-minute document links (served as attachments with the verified type); each call writes an `identity.documents.viewed` audit entry |
| POST | `/admin/identity-verifications/{id}/approve` · `/reject` | `identity:review` — `{expiresOn?}` (staff correction for a passport or licence; an expired document cannot be approved) · `{reason}` (required, shown to the customer). Either decision deletes the files at once. The customer is notified |
| POST · PATCH · POST | `/admin/customers/{id}/addresses` · `/addresses/{addressId}` · `/addresses/{addressId}/delete` — add, correct or remove a customer's address with the customer's own rules (one billing address, which can't be deleted; served countries; postal code; phone with country code) plus a required `reason`; audited as `customer.address.added_by_staff` / `updated_by_staff` / `deleted_by_staff` | `customers:edit_profile` |
| PATCH | `/admin/customers/{id}/profile` — correct `{fullName?, phone?, whatsappNumber? (empty clears it), country?, preferredCurrency?, reason}`; may change a name locked by a pending or verified ID; audited as `customer.profile.updated_by_staff` with the reason | `customers:edit_profile` |
| POST | `/admin/customers/{id}/suspend` · `/reactivate` · `/notes` | `customers:write` |
| POST | `/admin/customers/{id}/packages` | `packages:create_on_behalf` — register 1–10 expected packages for a customer, e.g. a pickup we arranged: `{pickupRef, pickupCarrierInr?, notifyCustomer?, packages:[…as `/me/packages`, without `invoiceKey`], acknowledgeShipCheck?}`. Items get source `STAFF_REGISTERED` and the `pickupRef`, and the customer gets one `PICKUP_ARRANGED` message for the submission (unless `notifyCustomer` is false); follow their status (`EXPECTED` → `STORED` …) in `/admin/locker-items`. `pickupRef` can be edited with `PATCH /admin/locker-items/{id}` |
| GET | `/admin/lockers` · `/admin/lockers/{id}` | `lockers:read` |
| POST | `/admin/lockers` | `lockers:write` |
| GET | `/admin/locker-items?status=` · `/admin/locker-items/{id}` | `lockers:read` |
| POST | `/admin/locker-items` (receive package) | `lockers:write` |
| PATCH | `/admin/locker-items/{id}` (status, weight, dims, location, condition, restrictions, clarification, move) | `lockers:write` |
| POST | `/admin/locker-items/{id}/photos/upload-url` · `/photos` | `lockers:write` |
| GET | `/admin/shopping-requests?status=` · `/{id}` | `shopping:read` |
| PATCH | `/admin/shopping-requests/{id}` (status, assignment, purchase records: `purchaseEntries` = one entry per supplier for a line; item notes) | `shopping:write` |
| POST | `/admin/shopping-requests/on-behalf` — create a request for a customer (`customerId`, `submissionKey`, `items`, optional `requestSource`, `notifyCustomer`) | `shopping:create_on_behalf` |
| POST | `/admin/shipments/on-behalf` — request a shipment for a customer (`customerId`, `submissionKey`, `itemIds`, `addressId`, optional `servicePreference`, `insuranceInterest`, `notes`, `acknowledgeWarnings`, `notifyCustomer`); same checks as `/me/consolidations`, answers `requiresAcknowledgement` when warnings must be confirmed | `shipments:create_on_behalf` |
| POST | `/admin/customers/{id}/shipping-estimate` — weight and carrier estimate for that customer's items | `shipments:create_on_behalf` |
| POST | `/admin/customers/{id}/uploads/reference-image` · `/uploads/verify` — reference images for that customer's request | `shopping:create_on_behalf` |
| GET / POST | `/admin/quotations` · `/preview` · `/{id}/send` · `/{id}/cancel` | `quotations:write` |
| POST | `/admin/quotations/{id}/approval-preview` `{offerCode?, applyOffers?}` · `/{id}/approve-on-behalf` `{confirm, reason, expectedTotal, expectedDiscountInr, payment: RECEIVED\|BANK_TRANSFER\|ONLINE, method?, reference?, offerCode?, applyOffers?}` — approve a sent quotation (also one past its date, or whose shipment or request staff already moved on by hand; never when an order already exists for it) for a customer who agreed or paid outside the website; the preview shows what they would pay. `RECEIVED` records the payment at once and also needs `payments:write`. The customer is notified; audited as `quotation.approved_on_behalf` with the reason | `quotations:approve_on_behalf` |
| GET | `/admin/quotations/{id}/pdf` — the quotation as the customer was sent it, as a PDF; 409 `QUOTATION_NOT_SENT` for a draft or a draft cancelled before sending | `quotations:write` |
| GET · POST | `/admin/quotations/{id}/deletion-preview` · `/{id}/delete` `{reason, confirm}` — delete a cancelled quotation and the notifications linking to it (`confirm` is its number); refused in any other status or if an order was made from it; audited as `quotation.deleted` | `records:delete` |
| POST | `/admin/shipping-calculator` — `{country, actualWeightKg, dimensionsCm?, billing?:{country,state?,gstin?}, optionId?, carrierChargeOverrideInr?, itemCount?, storageDays?, fragileItems?, productValueInr?, domesticShippingInr?, insuranceInr?, declaredValueInr?, otherCharges?, discountInr?, selected?:{SERVICE_KEY:boolean}, applyGst?}` → shipping options, every service (`available`, `selected`, `amountInr`, `basis`), the quote lines, GST split and total. Saves nothing · `/pdf` — the same plus `{customer?:{name,email,phone}, notes?}` → a branded PDF estimate (`EST-…`, base64), audited as `shipping_estimate.pdf` | `calculator:use` |
| GET | `/admin/shipments?status=` · `/{id}` · `/{id}/label` (A4 shipping label data; packed to picked up only) · `/admin/carriers` | `shipments:read` |
| PATCH | `/admin/shipments/{id}` (400 for `QUOTATION_PENDING`, `PAYMENT_PENDING` or `PAID` unless the quotation was sent, approved or paid; `GET /{id}` lists these as `statusBlockers`) · POST `/{id}/tracking-events` | `shipments:write` |
| GET | `/admin/gift-orders?status=` · `/{id}` (packing list, recipient, card text, shipping estimate) | `shipments:read` |
| PATCH | `/admin/gift-orders/{id}` (status, carrier, tracking) | `shipments:write` |
| GET | `/admin/payments?status=` · `/admin/orders` | `payments:read` |
| GET | `/admin/invoices` · `/admin/invoices/{id}/pdf` | `payments:read` (GST invoices, newest first · one invoice as a PDF) |
| POST | `/admin/walk-in-quotes` | `invoices:create_walk_in` — quote with a payment link for a walk-in customer (no account needed), domestic only: `{requestId, customerName, phone, email?, gstin?, pickup, delivery, billTo: PICKUP\|DELIVERY, lines:[{service: PICKUP_DELIVERY\|DOMESTIC_SHIPPING\|PACKING\|OTHER, description?, amountInr}], pricesIncludeGst, validDays? (1–30, default 7), sendEmail?}`; addresses are `{line1, line2?, city, stateCode, pincode}` in India. Returns the quote with `payUrl` and `displayStatus`. The same `requestId` returns the same quote; `GST_NOT_CONFIGURED` until GST is set up |
| GET | `/admin/walk-in-quotes?status=` · `/admin/walk-in-quotes/{id}` · `/admin/walk-in-quotes/{id}/invoice` | `invoices:create_walk_in` or `payments:read` (newest first · one quote · the paid quote's invoice PDF, issued if missing) |
| POST | `/admin/walk-in-quotes/{id}/send` · `/cancel` · `/record-payment` | `invoices:create_walk_in` — e-mail the link again (`{email?}`) · cancel an unpaid quote · record a payment taken in person (`{method: CASH\|UPI\|CARD\|BANK_TRANSFER, reference?}`), which issues and e-mails the invoice |
| GET | `/admin/offers` · `/admin/offers/{id}` | `offers:read` (offers and discount codes with usage · one offer with its audit trail) |
| POST · PUT | `/admin/offers` · `/admin/offers/{id}` | `offers:manage` (create · replace the editable fields, with `expectedVersion`; 409 when the code is already used). Fields include `personalCodes` (single-use codes can be generated) and `returnOnRefund` (default true) |
| GET | `/admin/customers/{id}/rewards` | `rewards:read` (account totals, lots, ledger) |
| POST | `/admin/customers/{id}/rewards/adjustments` | `rewards:adjust` (`{direction: ADD\|REMOVE, amountInr (paise, whole rupees), category: SERVICE_RECOVERY\|PROMOTIONAL, reason, expiryDays?}`; above the limit needs `rewards:adjust_large`) |
| GET | `/admin/referrals` | `rewards:read` (all referrals, newest first, with both customers' names and counts by status) |
| POST | `/admin/referrals/{referredUserId}/review` | `rewards:adjust` (`{decision: APPROVE\|REJECT, note?}` for a referral in review) |
| GET | `/admin/rewards/report?from=&to=` | `rewards:read` (outstanding credit by expiry month, pending, reserved, monthly movements) |
| GET | `/admin/offers/{id}/codes` | `offers:read` (the offer's personal single-use codes with status AVAILABLE · RESERVED · REDEEMED) |
| POST | `/admin/offers/{id}/codes` | `offers:manage` (generate a batch `{count: 1-1000, prefix: 2-10 letters/digits}` → `{batchId, items}`; the offer must have `personalCodes` on) |
| GET | `/admin/welcome-offer` | `offers:read` (welcome offer settings, codes sent and used, every customer's series with a pre-filled WhatsApp link) |
| POST | `/admin/welcome-offer/existing` | `offers:manage` (`{dryRun: true}` (default) counts customers who signed up earlier and have not ordered; `{dryRun: false}` sends them the first reminder now, 100 per call → `{started, failed, remaining}`) |
| GET | `/admin/new-year-offer` | `offers:read` (New Year offer settings, use of its two discounts, who was sent the email) |
| POST | `/admin/new-year-offer/send` | `offers:manage` (`{dryRun: true}` (default) lists who would get it; `{dryRun: false}` emails customers with news and offers on, 100 per call; `everyone: true` adds those who have not switched them on, never those who opted out, once each → `{sent, failed, remaining}`) |
| POST | `/admin/new-year-offer/test` | `offers:manage` (emails the offer to the signed-in staff member only) |
| POST | `/admin/payments/{id}/record` | `payments:write` |
| GET | `/admin/payment-issues` | `payments:read` (unpaid orders with no payment or a failed latest payment: order, customer, quotation, latest attempt, `canReopen`) |
| POST | `/admin/orders/{id}/start-payment` | `payments:write` (starts a payment for an unpaid order; 400 if one is already waiting; comes back `FAILED` if the provider still fails) |
| POST | `/admin/orders/{id}/reopen-quotation` | `payments:write` `{reason}` (cancels the unpaid order, quotation back to `SENT`, its subject back to awaiting approval; 400 while a payment is pending or authorised) |
| POST | `/admin/refunds` | `refunds:write` |
| GET | `/admin/support/tickets?status=` · `/{id}` | `support:read` |
| POST / PATCH | `/admin/support/tickets/{id}/messages` · `/{id}` | `support:write` |
| GET / POST / PATCH | `/admin/products` · `/{id}` · `/{id}/images/upload-url` | `catalog:write` |
| GET / PUT | `/admin/categories` | `catalog:write` |
| GET / PUT | `/admin/content` · `/admin/content/{slug}` | `content:write` |
| GET | `/admin/config` | `config:read` |
| PUT | `/admin/config` (`expectedVersion` required) | `config:write` (includes `couriers`, the courier master list, and `gst`, the invoice settings) |
| GET | `/admin/ship-check/data` · `/to-verify` · `/to-reverify` | Everything (rules with internal notes) · unverified rules · verified > 6 months ago — `shipcheck:manage` |
| POST · PUT · DELETE | `/admin/ship-check/rules` · `/rules/{id}` · POST `/rules/{id}/verify` `{expectedVersion}` | `shipcheck:manage` |
| PUT · DELETE | `/admin/ship-check/categories` · `/destinations` · `/notices` · `/sources` (`…/{id}`) · PUT `/eu-members` | `shipcheck:manage` |
| GET · POST | `/admin/ship-check/export` · `/import` `{dataset, mode: merge\|add-missing}` · `/load-starter` | Seed-format JSON — `shipcheck:manage` |
| GET | `/admin/ship-check/log?days=` · POST `/admin/ship-check/test` | `shipcheck:manage` |
| GET · POST | `/admin/ship-check/items?status&destination&queue=1` · `/items/{id}/review` `{result, note?}` | Shopping-list items not ✅ / review queue — `shopping:read` · `shopping:write` |
| POST | `/admin/shopping-requests/{id}/items/{itemId}/ship-check` (re-run) · `…/ship-check/review` | `shopping:write` |
| POST | `/admin/locker-items/{id}/ship-check` (re-run) · `…/ship-check/review` | `lockers:write` |
| GET | `/admin/audit?entityType=&entityId=` | `audit:read` |

Role → permission mapping: [`shared/src/rbac.ts`](../shared/src/rbac.ts) (summarised in the
[admin guide](admin-guide.md#roles)).
