import { SUPPORTED_DESTINATION_CODES, describeDestinations, formatMoney, gstApplyTo, isTaxed, lineTaxStatus, shippingHandlingPctText, type ChargeKind, type PlatformConfig } from '@rootslocker/shared';

/**
 * Built-in legal pages, served until an administrator saves their own version under
 * Content. Bodies are restricted markdown with {{placeholders}} that are filled from the
 * live configuration (fees, storage days, business details) — stored pages may use the
 * same placeholders, so prices on legal pages never drift from the pricing engine.
 *
 * These are drafts written for RootsLocker's service model. They must be reviewed by a
 * qualified lawyer before launch.
 */
export const LEGAL_DEFAULTS_UPDATED_AT = '2026-12-24T00:00:00.000Z';

export const LEGAL_DEFAULTS: Record<string, { title: string; body: string }> = {
  terms: {
    title: 'Terms & Conditions',
    body: `These terms form an agreement between you and RootsLocker and govern your use of the RootsLocker website, your customer account and our services. By creating an account, placing a request or using the site you confirm that you are at least 18 years old and agree to these terms. If you do not agree, please do not use the service.

## 1. Who we are
RootsLocker is operated by **{{legalName}}**, {{registeredAddress}} ("RootsLocker", "we", "us"). We help people buy from Indian sellers, receive and store those purchases at our India hub, combine them and ship them internationally. We also put together gift hampers on request and deliver them within India and abroad.

## 2. Our services
- **India locker:** a personal locker ID and our India hub address, which you use when buying from Indian sellers.
- **Personal shopping:** we purchase items on your behalf after you approve and pay a quotation.
- **Consolidation and repacking:** we combine items in your locker into fewer parcels. This can reduce the shipping cost, but not always.
- **International shipping:** we arrange delivery of your parcel to your address abroad through an independent carrier.
- **Gift hampers:** hampers we put together on request, delivered directly to a recipient in India or abroad.

These terms incorporate our [Privacy Policy](/legal/privacy/) and the service policies: [Personal Shopping Terms](/legal/personal-shopping-terms/), [Locker Terms](/legal/locker-terms/), [Shipping Policy](/legal/shipping-policy/), [Customs & Duties](/legal/customs-duties/), [Restricted Products](/legal/restricted-products/), [Refund Policy](/legal/refund-policy/) and [Cancellation Policy](/legal/cancellation-policy/).

## 3. Your account
- The details you give us — name, email, phone and delivery address — must be true, complete and kept up to date. Customs clearance and delivery depend on them.
- Keep your password safe and do not share it. You are responsible for activity on your account. Tell us immediately at {{supportEmail}} if you suspect unauthorised use.
- One locker per person. Lockers may not be resold, shared or used to run a forwarding business for others without our written agreement.

## 4. Acceptable use
You must not use the site or our services to:
- break any law in India, the destination country or anywhere else;
- give false, misleading or incomplete information to us, a carrier or a government authority;
- impersonate another person or misrepresent your connection with anyone;
- ship goods bought with stolen payment details or that you do not have the right to own or export;
- infringe anyone's intellectual property, privacy or other rights;
- interfere with, overload or attempt to gain unauthorised access to the site or our systems, or upload malicious code;
- scrape, harvest personal data from, or send automated requests to the site without our written permission.

## 5. Fraud prevention and verification
- Items sent to your locker must have been bought by you (or for you with the payer's permission) and paid for in full.
- We use fraud-screening tools and may ask you, or the seller, to confirm a purchase. We may hold a parcel until a purchase is verified.
- Carriers or customs authorities sometimes require proof of identity or address for a shipment. When that happens we will ask you for the document needed, use it only for that purpose and delete it as described in our [Privacy Policy](/legal/privacy/).

## 6. Quotations and prices
- Shopping requests, shipments and international gift orders are priced by **quotation**. A quotation lists every charge and is valid for {{quotationValidityDays}} days.
- Our standard fees are published on the [Pricing](/plans-pricing/) page. {{feeGstSentence}} You are billed in INR (₹); quotations, payments and shipments also show an approximate amount in your own currency, for information only.
- We act only after you approve and pay the quotation. If something changes before we act — for example a seller raises a price — we send a revised quotation and will not proceed without your approval.

## 7. Payment and billing
- Payments are processed by our payment partners. We do not store your full card details.
- Your bank or card issuer may charge currency conversion or international transaction fees; these are outside our control.
- Please check every charge. Tell us about any billing error within **30 days** of the charge so we can investigate and correct it.

## 8. Receiving parcels
Parcels must be addressed with your name and locker ID. We receive and handle parcels as described in the [Locker Terms](/legal/locker-terms/), including what happens to parcels we cannot identify. We forward goods only — we do not forward letters, passports or identity documents, bank or credit cards, gift cards or SIM cards.

## 9. Inspection
We photograph every parcel on arrival at our hub, so that its condition on arrival is on record. We may open a package where needed to identify it, to check that it can be shipped, or where the law requires. These checks are not a test of whether an item works, and they are not a guarantee of quality or authenticity.

## 10. Exports and customs
When you ship with us, you appoint RootsLocker as your agent to prepare export documents (such as the commercial invoice and air waybill) and to hand your parcel to a carrier. You remain the exporter and importer of the goods. You are responsible for describing your items accurately and for complying with the import rules of the destination country. Duties and taxes are payable by you or your recipient. See [Customs & Duties](/legal/customs-duties/).

## 11. Prohibited and restricted items
You must not ask us to buy, receive, store or ship anything listed as prohibited in our [Restricted Products Policy](/legal/restricted-products/) and on the [Prohibited items](/prohibited-items/) page, or anything that is illegal in India or the destination country. Customs and law-enforcement authorities may inspect parcels at our hub or in transit. If a prohibited item is found, it may be seized by the authorities or held by us, your account may be placed on hold while we review it, and we may report the matter where the law requires.

## 12. Shipping and carriers
International transport is performed by independent carriers such as express couriers and postal services, and their conditions of carriage also apply to your shipment. If a carrier re-measures or re-weighs a parcel and charges more because the details differ from those declared, we will pass the difference on to you. Delivery dates are estimates and are not guaranteed. See the [Shipping Policy](/legal/shipping-policy/).

## 13. Claims
- Report a problem with a delivered parcel within the time limits in the [Shipping Policy](/legal/shipping-policy/), with photos of the outer box, packaging and items. We strongly recommend recording a video while opening your parcel.
- We may ask for purchase invoices and further information to support a claim.
- Knowingly false or exaggerated claims are a breach of these terms; we may recover our investigation costs and close the account.

## 14. Our liability
- We take reasonable care of items while they are in our possession. For loss of or damage to an item at our hub, our liability is limited to the value you paid for it as shown on the purchase invoice.
- Once a parcel is handed to a carrier, loss or damage in transit is compensated under the carrier's conditions of carriage — which are limited by international conventions for air and road transport — and any shipment protection you bought. We lodge and pursue the claim for you.
- If we send a parcel to the wrong address by our mistake, we will recover and redeliver it at our cost or, if it cannot be recovered, refund the value of the contents, our fees and the shipping cost.
- We are not responsible for parcels taken from your doorstep after the carrier has recorded delivery at your address.
- We are not liable for indirect or consequential loss, or for loss caused by delay, by information you gave us that was incorrect, or by events beyond our reasonable control (see section 19).
- Nothing in these terms limits liability that cannot be limited under applicable law, including your rights as a consumer.

## 15. Indemnity
You agree to reimburse us for fines, penalties, duties, charges and reasonable costs we have to pay because of goods you sent to your locker or asked us to ship, incorrect information you gave, or your breach of these terms.

## 16. Inactive accounts
If an account has had no sign-in, items or orders for 24 months, we may close it after giving you at least 30 days' notice by email. Any money we hold for you will be refunded before the account is closed.

## 17. Suspension and termination
You may close your account at any time once there are no items, open orders or unpaid charges on it. We may suspend or close an account, or refuse service, if it is used in breach of these terms, for fraud or for prohibited goods, or if charges remain unpaid. Where possible we will tell you why and let you arrange for any lawful items in your locker to be shipped or returned.

## 18. Website content and intellectual property
The RootsLocker name, logo, website content and software belong to us or our licensors. You may use the site for your personal use of our services only. You may not copy, reproduce, reverse engineer or commercially exploit any part of it without our written permission. If you believe content on our site infringes your rights, email {{supportEmail}} with the details and we will review it promptly.

## 19. Events beyond our control
We are not responsible for delays or failures caused by events beyond our reasonable control, including natural disasters, epidemics, war, civil unrest, strikes, government or customs action, carrier or airline disruption, and failures of utilities or telecommunications networks.

## 20. Third-party sellers and links
Products bought from third-party sellers are sold by those sellers, and their terms, warranties and return policies apply. Links to other websites are provided for convenience; we are not responsible for their content.

## 21. Changes to these terms
We may update these terms. The date at the top of this page shows the current version. We will tell you about material changes by email or in your account before they take effect. Orders already paid are governed by the terms in force when you paid.

## 22. Disputes and governing law
If you have a complaint, please contact our Grievance Officer first (section 24) so we can try to resolve it. These terms are governed by the laws of India. Subject to your rights as a consumer to bring proceedings where you live or before a consumer commission, the courts at **{{jurisdiction}}** have exclusive jurisdiction.

## 23. General
If any part of these terms is found unenforceable, the rest remains in force. A failure or delay in enforcing any right is not a waiver of it. You may not transfer your rights under these terms without our consent. These terms, together with the policies listed in section 2, are the entire agreement between us about their subject matter. They are written in English, and the English version prevails over any translation.

## 24. Grievance officer and contact
Questions: {{supportEmail}}. Complaints are handled by our Grievance Officer, **{{grievanceOfficerName}}**, at {{grievanceOfficerEmail}}. We acknowledge complaints within 48 hours and aim to resolve them within 30 days.`,
  },

  privacy: {
    title: 'Privacy Policy',
    body: `This policy explains what personal data **{{legalName}}** ("RootsLocker") collects, why, and the choices you have. We process personal data in accordance with India's Digital Personal Data Protection Act, 2023 and the Information Technology Act, 2000, and — where they apply to you — the data protection laws of the country you live in.

## What we collect
- **Account data:** name, email address, phone number, country, preferred currency and password (stored by our identity provider in hashed form — we never see it).
- **Addresses:** your delivery addresses and, for gift orders, the recipient's name, address and phone number.
- **Orders and items:** shopping requests, product links, seller invoices, item photos, weights and dimensions, shipment and tracking details.
- **Payments:** amounts, currency and payment status. Card details are handled by our payment partners and are not stored by us.
- **Customs data:** information needed for export and import, such as item descriptions and values and, where a destination requires it, an identity or tax number.
- **Verification documents:** only when a carrier, customs authority or fraud check requires it, a copy of an identity or address document.
- **Support:** messages you send us and our replies.
- **Technical data:** IP address, device and browser type, pages visited and security logs, used to operate and protect the service.

## Why we use it
- To provide the service: create your locker, buy, receive, store, pack and ship items, and deliver gifts.
- To communicate with you about orders, quotations, payments and storage deadlines.
- To meet legal obligations, including tax, export, customs and accounting records.
- To prevent fraud and abuse and to keep the service secure.
- To understand how the site is used so we can improve it, using aggregated information wherever possible.
- With your consent, to send you offers and festival collections. You can withdraw consent at any time using the link in any marketing email or in your account.

We do not use automated decision-making that has legal or similarly significant effects on you.

## Who we share it with
We share only what is needed:
- **Carriers and customs brokers** to transport and clear your parcels, including in the destination country.
- **Sellers** when we buy on your behalf (your locker address, not your home address).
- **Payment partners** to process payments and screen for fraud.
- **Cloud, email and support providers** that host our systems and send messages on our behalf, under contracts that require them to protect your data.
- **Authorities** where the law requires it, for example customs or law-enforcement requests.
- **A buyer or successor** if our business is reorganised, merged or sold, in which case we will tell you before your data becomes subject to a different privacy policy.

We do not sell your personal data.

## International transfers
Because we ship internationally, some data (for example your delivery address and the parcel's contents) must travel with your parcel to the destination country and to carriers operating there. Our systems are hosted with a major cloud provider, with safeguards to protect your data wherever it is processed.

## How long we keep it
- Account data: while your account is open.
- Order, invoice and customs records: for as long as Indian tax and customs law requires (generally eight years).
- Item photos: until the item has been delivered and any claim period has passed.
- Verification documents: deleted within 90 days after the check they were collected for, unless the law requires us to keep them longer.
- Security logs and usage data: for a limited period, unless needed to investigate an incident.

## Your rights
You may ask to access, correct, complete or erase your personal data, withdraw consent, and nominate someone to exercise your rights if you are unable to. You can update your profile and addresses in your account at any time. Some data must be kept to meet legal obligations even after you close your account. To exercise your rights, email {{grievanceOfficerEmail}}.

## If someone else gave us your details
If you are the recipient of a gift or parcel arranged by someone else, we use your details only to deliver it. You can ask the sender to update or remove them, or contact us directly.

## Security
We use encryption in transit and at rest, access controls with multi-factor authentication for staff, and audit logging of administrative actions. No system is completely secure; we will notify you and the authorities of a personal data breach as the law requires.

## Cookies and analytics
We use the cookies and local storage needed to keep you signed in, remember your preferences (such as your display currency) and protect the service.

We also use Google Analytics, through Google Tag Manager, to understand how visitors use our website so we can improve it. It records things such as the pages you visit, how you reached us, your device and browser, and your approximate location (country or city), using cookies such as _ga. Google processes this data on our behalf. Visitors in the European Economic Area, the United Kingdom and Switzerland are not given analytics cookies; for them Google receives only measurements without cookies. Our staff pages are not measured. We do not use advertising cookies, and we do not send your name, email address or account details to Google Analytics. You can block analytics cookies in your browser settings or with Google's opt-out add-on (https://tools.google.com/dlpage/gaoptout).

## Children
Our services are for adults. We do not knowingly collect personal data from children.

## Changes
We may update this policy. The date at the top shows the current version, and we will tell you about material changes.

## Contact and grievances
Grievance Officer: **{{grievanceOfficerName}}**, {{grievanceOfficerEmail}}, {{legalName}}, {{registeredAddress}}. If you are not satisfied with our response, you may complain to the Data Protection Board of India or your local data protection authority.

See also the [Data Processing & Privacy Notice](/legal/data-processing/).`,
  },

  'shipping-policy': {
    title: 'Shipping Policy',
    body: `## Where we ship
We ship from our India hub to {{destinations}}. Ask us about other countries. Some items cannot be sent to some countries — see [Restricted Products](/legal/restricted-products/).

## Carriers and service levels
We work with international express couriers and postal services. When you request a shipment you choose from the options available for your parcel and destination, each with its price and estimated delivery time. The carrier's conditions of carriage apply to your shipment.

## How shipping is priced
Carriers charge by **chargeable weight** — the greater of the actual weight and the volumetric weight (length × width × height in cm ÷ 5,000). Good packing keeps volumetric weight down, which is why consolidating and repacking can sometimes lower the cost, though not always. The price is confirmed on a quotation before you pay. If a carrier re-weighs or re-measures a parcel and charges more, the difference is payable by you; we will show you the carrier's figures.

## Size and weight limits
Each carrier sets its own limits. As a guide, a single piece usually cannot exceed 70 kg or about 120 cm on its longest side. Larger consignments may need to be split into several parcels or shipped by a freight service on request.

## Consolidation and packing
You may combine any items in your locker into one shipment. We remove bulky seller boxes where safe to do so, pack fragile items with protective material and seal parcels with tamper-evident tape. Our forwarding & consolidation fee is {{packagingFee}} per outbound shipment; when you ask for them, removing the seller boxes is {{repackFee}} per shipment, extra protection for fragile items is {{fragileProtectionFee}} per item, and gift preparation starts from {{giftPreparationFee}}. Repacking may change the weight of your parcel (removing boxes usually lowers it, protection and gift materials add to it), so the estimate you see is only a guide. Our shipping handling fee is {{shippingHandlingFee}}, shown separately from the carrier's charge on your quotation. {{feeGstSentence}} Because we photograph every parcel on arrival, you can see what has arrived before you ship.

## How long each step takes
- **Arrival:** every parcel is photographed on arrival and added to your locker within 1–2 business days of reaching our hub.
- **Consolidation:** packed within 1–2 business days of your request.
- **Dispatch:** handed to the carrier within 1–2 business days of payment.

Business days are Monday to Saturday, excluding Indian public holidays. Festival periods and customs checks can add time.

## Delivery estimates
Delivery times shown are the carrier's estimates, not guarantees. Customs clearance, public holidays, weather and remote locations can cause delays.

## Tracking
Every shipment has a tracking number, shown in your account with its timeline. We email you when your parcel is dispatched.

## Shipment protection
Carriers' standard liability is limited and usually based on weight. Where offered, you can buy shipment protection on your quotation to cover the declared value of the contents against loss or damage in transit. It does not cover duties and taxes, damage to outer packaging, indirect loss or delay, and it may not be available for some destinations.

## Customs documents
We prepare a commercial invoice using the item descriptions and values from purchase invoices. We will not under-declare values or mis-describe items. Duties and taxes are payable by the recipient — see [Customs & Duties](/legal/customs-duties/).

## Delivery problems and claims
- If the carrier cannot deliver because the address is wrong or incomplete, or the recipient refuses the parcel or does not pay duties, any return, re-delivery or storage charges are payable by you.
- Please inspect your parcel on delivery and, if possible, record a video while opening it.
- Report **visible damage** to the carrier and to us within **48 hours** of delivery, and **missing items** within **7 days**, with photos of the outer box, packaging and items. Claims reported later may not be accepted by the carrier.
- Report a parcel that has not arrived within 7 days after its latest estimated delivery date, so we can open an investigation with the carrier.
- Claims are settled under the carrier's conditions of carriage, up to the declared value, and any shipment protection you bought.

## Gift hamper delivery
Hampers delivered within India are sent by domestic courier. Delivery takes at least {{giftMinLeadDays}} days, and up to {{giftLocalDeliveryDays}} business days after dispatch for some locations, so choose a delivery date at least {{giftMinLeadDays}} days ahead; we confirm the date on your quotation. International hamper deliveries are quoted per destination after an eligibility check.`,
  },

  'refund-policy': {
    title: 'Refund Policy',
    body: `## Personal shopping
- **Before we purchase:** if you cancel a paid shopping request before we place the order, we refund the full amount you paid, including the Personal Shopper fee.
- **We cannot buy an item:** if an item is out of stock or the seller will not accept our order, so we never place it, we refund its product cost and the service fee for that item.
- **After we purchase:** the Personal Shopper fee ({{personalShoppingFeePct}}% of the product value, minimum {{minimumServiceFee}} per request) is earned once we have placed the order and is **not refunded**, even if the seller later cancels, cannot supply the item or it never reaches our hub. In those cases we refund the product cost once the seller refunds us. We can arrange a return to the seller if the seller's return policy allows it (see below).

## Returns to Indian sellers
We can return an item to its seller while it is still at our hub. Return postage within India is charged at cost, and any restocking or return fee charged by the seller is payable by you. Please check a seller's return policy before buying — some sellers do not accept returns, and time limits apply. Once an item has been shipped to you abroad, we can help with a return only if you send it back to our hub at your own cost and the seller still accepts it.

## Refunds from sellers
When a seller refunds a personal-shopping purchase, we pass the refund on to you once we receive it — to your original payment method, or, if you ask us to, towards another quotation.

## Items that cannot be returned
If a seller will not accept a return, we can, at your choice: forward the item to an address in India (at cost), ship it to you with your next parcel, donate it, or dispose of it with your written permission. We cannot refund the price of an item on a seller's behalf.

## Items that arrive damaged or wrong at our hub
We photograph every parcel on arrival. If an item arrives damaged or is not what was ordered, we tell you and, for personal-shopping orders, contact the seller for a replacement or refund on your behalf.

## Shipping charges
Shipping charges are refunded in full if we cancel a paid shipment before it is handed to the carrier. Once a parcel is with the carrier, shipping charges are not refundable. For loss or damage in transit, see the claims section of the [Shipping Policy](/legal/shipping-policy/).

## Gift hampers
- Food, sweets and perishable products cannot be returned for hygiene reasons unless they arrive damaged, defective or expired.
- If a hamper arrives damaged or incorrect, tell us within **48 hours** of delivery with photos. We will replace it or refund it.
- Cancellations of gift orders are covered by the [Cancellation Policy](/legal/cancellation-policy/).

## Fees that are not refundable
Storage fees for days already used, handling fees for items already received, and customs duties or taxes paid to authorities are not refundable by us.

## How refunds are paid
Refunds go back to the original payment method, in the currency you paid. We start the refund within 3 business days of approving it; your bank may take a further 5–10 business days. Currency conversion charges applied by your bank or card issuer, and differences caused by exchange-rate movements, are outside our control.

## Billing errors
If you think you have been charged incorrectly, tell us within 30 days of the charge and we will investigate and correct any error.

## Questions
Email {{supportEmail}} with your order or shipment number.`,
  },

  'cancellation-policy': {
    title: 'Cancellation Policy',
    body: `## Shopping requests
- You may cancel a request free of charge at any time before you pay the quotation.
- After payment, you may cancel until we have placed the order with the seller, and receive a full refund.
- After we have placed the order, we will ask the seller to cancel it. If the seller agrees, we refund the product cost once the seller refunds us; the Personal Shopper fee ({{personalShoppingFeePct}}% of the product value, minimum {{minimumServiceFee}} per request) is not refunded once the order is placed. If not, the item will be delivered to your locker and you can ask us to return it under the [Refund Policy](/legal/refund-policy/).

## Quotations
Quotations expire after {{quotationValidityDays}} days. An expired quotation is cancelled automatically; you can request a new one.

## Shipments
You may cancel a shipment request until the parcel has been packed. After packing, cancellation may incur the packaging charge. After the parcel is handed to the carrier, it cannot be cancelled.

## Gift hampers
- You may cancel a gift order before it is prepared for dispatch for a full refund.
- Once the hamper has been prepared or dispatched, it cannot be cancelled because food products cannot be resold.
- You may change the delivery date or gift message before dispatch by contacting us at {{supportEmail}}.

## Cancellation by us
We may cancel an order if an item is unavailable, cannot lawfully be shipped to the destination, or if we suspect fraud. You will receive a full refund of anything you paid for the cancelled part of the order.`,
  },

  'restricted-products': {
    title: 'Restricted Products Policy',
    body: `This policy sets out how we treat prohibited and restricted items. The lists of items, with examples and the conditions for each, are on our [Prohibited items](/prohibited-items/) page, which forms part of this policy. You can check a single item with [Can I ship this?](/can-i-ship-this/). Rules on what can be exported from India and imported into your country change often and differ by carrier, so the lists are guidance, not a complete list — **please ask us before buying** if you are unsure.

## Prohibited and restricted: the difference
**Prohibited** items cannot be shipped by us to any destination. **Restricted** items can be shipped only under conditions — to certain countries, in limited quantities, with documents, or by particular carrier services.

## How we decide
We check every item before shipping against three sets of rules: India's export rules, the customs rules of the destination country, and our carriers' rules. An item that fails any one of them cannot be shipped. An item marked as restricted in your locker cannot be shipped until it has been verified.

## Your responsibilities
- Do not ask us to buy, receive, store or ship a prohibited item.
- Describe and declare every item accurately, and follow the conditions that apply to restricted items (packing, quantity, documents and carrier service).
- For medicines, follow the conditions on the [Prohibited items](/prohibited-items/) page. You are responsible for checking that the destination country allows the import and for confirming the medicine, strength and quantity before we ship. We do not give medical advice.
- Erase your data from used phones and computers before shipping; we are not responsible for data or software on them.

## Country-specific rules
Your destination's customs authority decides what is admitted. Where we know a country blocks a category, items in that category are marked as not shippable to that country in your account. If you are unsure about an item, ask us at {{supportEmail}} before buying.

## What happens to prohibited or counterfeit items
If a prohibited or apparently counterfeit item arrives at our hub, we will not ship it and will tell you. You can have it returned to the seller or sent to an address in India at your cost. Items that are illegal to hold may be handed to the authorities. Items not returned or collected within 30 days of our notice may be disposed of.`,
  },

  'customs-duties': {
    title: 'Customs & Duties',
    body: `## Who pays
Import duties, taxes (such as VAT, GST or sales tax) and clearance fees are charged by the destination country and are payable by the recipient, usually to the carrier before or at delivery. They are **not included** in RootsLocker prices unless a quotation says so.

## Our role
We act as your agent to prepare export documents and hand your parcel to the carrier. You remain the exporter and importer of the goods and are responsible for complying with the import rules of your country.

## How duties are calculated
Duties are generally based on the value of the goods, the shipping cost, the type of item (its tariff classification) and the destination's rules. Many countries do not charge duty or tax below a **duty-free threshold** (often called the de minimis value), but thresholds vary widely and some countries charge tax on every import. Carriers may add a fee for paying duties on your behalf. Check your country's customs website for current rules.

## Duty-free thresholds by destination
Many countries have removed or are removing their duty-free limits for low-value parcels. **Expect duty or tax on every parcel unless your country's customs authority says otherwise.** The figures below are a rough guide only, not a promise that your parcel will clear without charges.

### Recent changes (checked 22 November 2026)
- **United States:** no duty-free allowance. The US$800 exemption has been suspended for all countries since 29 August 2025, and duty applies to every parcel. [U.S. Customs and Border Protection](https://www.cbp.gov/trade/basic-import-export/e-commerce)
- **European Union** (Belgium, France, Germany, Ireland, Italy, Luxembourg, Malta, Netherlands, Poland, Spain, Sweden): the €150 customs duty exemption ended on 1 July 2026. A flat €3 customs duty per item type now applies to parcels up to €150, and VAT has applied from the first euro since 2021. [European Commission](https://taxation-customs.ec.europa.eu/)
- **United Kingdom:** VAT is charged on all imports. The £135 customs duty relief still applies for now, but the government has announced that it will be removed. [GOV.UK](https://www.gov.uk/goods-sent-from-abroad)
- **Japan:** goods worth ¥10,000 or less are currently exempt. Japan's 2026 tax reform removes the consumption tax exemption for these goods from April 2028. [Japan Customs](https://www.customs.go.jp/english/)
- **Australia:** the AUD 1,000 border threshold remains, but 10% GST on goods of AUD 1,000 or less is collected at the point of sale. [Australian Taxation Office](https://www.ato.gov.au/)

### Other destinations
For Bahrain, Canada, Hong Kong, Kuwait, Malaysia, New Zealand, Oman, Qatar, Saudi Arabia, Singapore, South Korea, Switzerland and the United Arab Emirates, check the current duty-free threshold on the official customs website below before you buy. We do not publish figures for these countries because they change often and we have not confirmed current values.

### Official customs websites
- Australia: [Australian Border Force](https://www.abf.gov.au/)
- Bahrain: [Bahrain Customs](https://www.bahraincustoms.gov.bh/)
- Canada: [Canada Border Services Agency](https://www.cbsa-asfc.gc.ca/)
- European Union: [European Commission — Taxation and Customs Union](https://taxation-customs.ec.europa.eu/)
- Hong Kong: [Hong Kong Customs and Excise Department](https://www.customs.gov.hk/)
- Japan: [Japan Customs](https://www.customs.go.jp/english/)
- Kuwait: [Kuwait General Administration of Customs](https://www.customs.gov.kw/)
- Malaysia: [Royal Malaysian Customs Department](https://www.customs.gov.my/)
- New Zealand: [New Zealand Customs Service](https://www.customs.govt.nz/)
- Oman: [Royal Oman Police — Customs](https://www.customs.gov.om/)
- Qatar: [Qatar General Authority of Customs](https://www.customs.gov.qa/)
- Saudi Arabia: [Zakat, Tax and Customs Authority](https://zatca.gov.sa/en/)
- Singapore: [Singapore Customs](https://www.customs.gov.sg/)
- South Korea: [Korea Customs Service](https://www.customs.go.kr/english/)
- Switzerland: [Federal Office for Customs and Border Security](https://www.bazg.admin.ch/)
- United Arab Emirates: [UAE Government portal — import rules](https://u.ae/en/information-and-services/business/import-and-export)
- United Kingdom: [GOV.UK — tax and duty on goods sent from abroad](https://www.gov.uk/goods-sent-from-abroad)
- United States: [U.S. Customs and Border Protection](https://www.cbp.gov/)

## Declared values
We declare the actual price paid, taken from the purchase invoice, with a clear description and quantity of each item. For used items, a fair current value is declared. We need the value of every item to do this correctly. We cannot declare a lower value or mis-describe items: incorrect declarations can lead to fines, seizure or delay, and are an offence in many countries.

## Gifts and samples
A parcel can be declared as a gift only when it genuinely is one — for example a gift hamper you send to someone. Goods you bought for yourself are purchases, not gifts, and are declared as such. Nothing is declared as a sample unless it is one.

## Documents
We prepare a commercial invoice for every international shipment. Some countries require the recipient's identity or tax number for clearance (for example, a personal customs clearance code in South Korea). Add it to your address in your account when asked.

## Delays and inspections
Customs may inspect, hold or request more information about a parcel. We will provide any documents we can. Delays caused by customs are outside our control.

## If duties are not paid or the parcel is refused
If you do not pay the duties, refuse the parcel, or customs refuses entry, the carrier may return the parcel to India, abandon it or destroy it. If it is returned, the return shipping, any Indian import charges and any storage or administrative charges are payable by you. Shipping charges and our fees are not refunded when a parcel is refused.

## Gift hampers abroad
For international gift orders we tell you before payment whether duties are expected to be charged to the recipient.`,
  },

  'personal-shopping-terms': {
    title: 'Personal Shopping Terms',
    body: `## How it works
- You submit a request with product links or descriptions, quantities and any preferences (size, colour, alternatives).
- We find the items, check the price and whether they can be shipped to your country, then send you one quotation for the whole request. Product prices on it are the shop prices **including GST**, as we expect them.
- You approve and pay the quoted amount. We then buy the items as your agent; the shops bill RootsLocker, GST included, and deliver to your locker.
- We add the shop invoices and photos of what we bought to your request in your account.

## Fees
Our service fee is **{{personalShoppingFeePct}}%** of the product value, with a minimum of {{minimumServiceFee}} per request. Receiving items into your locker is covered by the forwarding & consolidation fee ({{packagingFee}} per outbound shipment). {{feeGstSentence}} All charges are shown on the quotation.

## Price differences (±{{priceTolerancePct}}%)
Seller prices, GST and stock can change between the quotation and the purchase, so the shop's final bill may differ from the quoted product price by up to **±{{priceTolerancePct}}%**. You pay the quoted amount; once we have bought your items, the difference between the shop bills (GST included) and the quoted product price is **added to or deducted from your final bill** (the shipping quotation for those items), shown as a separate line with the shop bill and the quoted price. If a shop asks more than {{priceTolerancePct}}% above the quoted product price, we will not buy without your approval. If an item cannot be bought, we refund it as set out in the [Refund Policy](/legal/refund-policy/).

## Buying on your behalf
We buy as your agent from sellers you choose or approve, in shops or online anywhere in India. The contract of sale is with the seller, and the seller's warranty, return and quality terms apply. We choose reputable sellers where you leave the choice to us, but we cannot guarantee the quality, authenticity, fit or performance of third-party products, or a seller's delivery times. If we cannot complete a purchase for any reason, we refund you as set out in the [Refund Policy](/legal/refund-policy/).

## Checks and restrictions
We will not buy items that cannot legally be exported from India, cannot be shipped to your country, or appear counterfeit. Medicines are bought only under the conditions in our [Restricted Products Policy](/legal/restricted-products/). If we find a problem after quoting, we tell you and refund the affected items.

## Returns and exchanges
If an item arrives wrong or damaged, we contact the seller on your behalf. Returns depend on the seller's policy and time limits; return postage within India is charged at cost. See the [Refund Policy](/legal/refund-policy/).

## Invoices and photos
The shop invoices (issued to RootsLocker, GST included) and photos of your purchased items are shown on your request in your account. The invoices are also kept with your locker items and used for customs declarations.`,
  },

  'locker-terms': {
    title: 'Locker Terms',
    body: `## Your locker
Every account receives a free India locker with a unique locker ID. When you buy from Indian sellers, use our India hub address and **include your name and locker ID** in the address, exactly as shown in your account.

## Parcels we cannot identify
If a parcel arrives without a locker ID, or with a name or ID we cannot match, we try to identify its owner from the name, order number and tracking details. You can help by registering expected parcels in your account. Parcels we cannot identify within 30 days may be returned to the sender or disposed of.

## Receiving items
When a parcel arrives we match it to your locker, record its weight and dimensions and add it to your locker, usually within 1–2 business days. We photograph every parcel on arrival. Receiving and registering items is covered by the forwarding & consolidation fee ({{packagingFee}} per outbound shipment). Please check the photos and tell us straight away if an item is not what you ordered.

## What we cannot accept
- Parcels requiring payment on delivery (cash on delivery) — please pay sellers in full online.
- Parcels that arrive visibly damaged or leaking, which are refused where possible.
- Letters, identity documents, bank, credit and gift cards, and SIM cards, which we do not forward.
- Items listed as never shipped on the [Prohibited items](/prohibited-items/) page. We may refuse, return or hand such items to the authorities.

## Storage
{{storageTerms}}

## Unclaimed and abandoned items
If storage charges remain unpaid for 60 days after the storage allowance ends, and we have sent you at least two reminders, the items may be treated as abandoned. We may then sell, donate or dispose of them to recover our costs, as permitted by law.

## Our responsibility
We take reasonable care of items at our hub. Our liability for loss or damage while items are in our care is limited to the purchase value shown on the invoice. See our [Terms & Conditions](/legal/terms/).`,
  },

  'data-processing': {
    title: 'Data Processing & Privacy Notice',
    body: `This notice summarises how we handle personal data in each part of the service. Our full [Privacy Policy](/legal/privacy/) applies.

## When you create an account
We use your name, email, phone and country to create your account and locker. Your sign-in is handled by our identity provider; your password is never visible to us.

## When items arrive at our hub
We record the seller, item descriptions, weights, dimensions and photos. Photos are visible only to you and to authorised staff.

## When you ship
Your delivery address, phone number, item descriptions and values are shared with the carrier and customs authorities in India and the destination country, as required to transport and clear your parcel.

## When a document is needed
If a carrier, customs authority or fraud check requires an identity or address document, we ask for it, use it only for that purpose and delete it within 90 days unless the law requires us to keep it.

## When you send a gift
We use the recipient's name, address and phone number only to deliver the gift, and your gift message only to print it on the card. We do not market to gift recipients.

## When you pay
Payment details are entered with our payment partners. We receive only the status, amount and a reference.

## Staff access
Staff access personal data only when needed for their role. Access is protected by multi-factor authentication, and every administrative change is recorded in an audit log.

## Your choices
You can update your profile and addresses at any time in your account, and email {{grievanceOfficerEmail}} to access, correct or erase your data or to withdraw consent.`,
  },
};

/** Values available as {{placeholders}} in legal pages. */
export function legalPlaceholders(config: PlatformConfig): Record<string, string> {
  const inr = (amount: number) => formatMoney({ amount, currency: 'INR' });
  return {
    ...config.business,
    personalShoppingFeePct: String(config.personalShoppingFeePct),
    priceTolerancePct: String(config.personalShopperPriceTolerancePct ?? 5),
    minimumServiceFee: inr(config.minimumServiceFeeInr),
    handlingFee: inr(config.handlingFeeInr),
    packagingFee: inr(config.packagingFeeInr),
    repackFee: inr(config.repackFeeInr),
    fragileProtectionFee: inr(config.fragileProtectionPerItemInr),
    giftPreparationFee: inr(config.giftPackagingFromInr),
    freeStorageDays: String(config.freeStorageDays),
    storageFeePerDay: inr(config.storageFeePerDayInr),
    shippingHandlingFee: `${shippingHandlingPctText(config)} of the international shipping cost (minimum ${inr(config.shippingHandlingFeeMinInr)})`,
    // No free-storage promise until the storage policy is confirmed in configuration.
    storageTerms: config.storagePolicyConfirmed
      ? `- Each item is stored free for **${config.freeStorageDays} days** from the day it is received.\n- After that, storage is charged at ${inr(config.storageFeePerDayInr)} per day for the whole locker, however many items it holds. The charge runs from the day the longest-stored item's free period ends.\n- We email you before the storage allowance ends.`
      : '- The storage allowance and any storage fees are confirmed with you before items are received, and shown in your locker.\n- We email you before any storage fee applies.',
    // What GST is charged on, from Admin → GST.
    feeGstSentence: gstSentence(config),
    quotationValidityDays: String(config.quotationValidityDays),
    giftMinLeadDays: String(config.giftMinLeadDays),
    destinations: describeDestinations(SUPPORTED_DESTINATION_CODES),
    giftLocalDeliveryFee: inr(config.giftLocalDeliveryFeeInr),
    giftLocalDeliveryDays: `${config.giftLocalDeliveryDays.min}–${config.giftLocalDeliveryDays.max}`,
  };
}

/** Replaces known {{placeholders}}; unknown ones are left visible so mistakes are noticed. */
export function fillPlaceholders(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{(\w+)\}\}/g, (match, name: string) => values[name] ?? match);
}

/**
 * The policy pages' GST wording, following Admin → GST: the rate, the kinds of charge switched on, and how customers
 * abroad are treated (worked out by the same rules as quotations and invoices).
 */
export function gstSentence(config: Pick<PlatformConfig, 'gst'>): string {
  const g = config.gst;
  const pct = g.defaultRatePct;
  const on = gstApplyTo(g);
  if (!(pct > 0)) return '';
  const join = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]);
  const taxed = [
    ...(on.serviceCharges ? ['our fees (including the shipping handling fee)'] : []),
    ...(on.carrierCharges ? ['the carrier’s shipping charge'] : []),
    ...(on.domesticShipping ? ['domestic shipping within India'] : []),
  ];
  const out: string[] = [];
  if (taxed.length) {
    out.push(`GST at ${pct}% is added to ${join(taxed)} where it applies, as CGST + SGST or IGST depending on the place of supply, and shown on your quotation.`);
    const abroad = (kind: ChargeKind) => lineTaxStatus(kind, { customer: { country: 'US' } }, g);
    if (abroad('FORWARDING') === 'EXPORT' && abroad('CARRIER') === 'EXPORT') {
      const hub = isTaxed(abroad('STORAGE')) ? ', except storage and hub services in Kerala, which carry CGST + SGST' : '';
      out.push(`For customers outside India, our fees and the shipping charge are exports without GST${hub}.`);
    }
  }
  if (on.productPrice) out.push('Prices of goods we sell (Shop products and hampers) include GST.');
  out.push('We do not add GST to the cost of products we buy for you as your agent.');
  return out.join(' ');
}
