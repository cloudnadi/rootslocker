import { formatMoney, type PlatformConfig } from '@rootslocker/shared';

/**
 * Built-in legal pages, served until an administrator saves their own version under
 * Content. Bodies are restricted markdown with {{placeholders}} that are filled from the
 * live configuration (fees, storage days, business details) — stored pages may use the
 * same placeholders, so prices on legal pages never drift from the pricing engine.
 *
 * These are drafts written for ROOTSLOCKER's service model. They must be reviewed by a
 * qualified lawyer before launch.
 */
export const LEGAL_DEFAULTS_UPDATED_AT = '2026-09-29T00:00:00.000Z';

export const LEGAL_DEFAULTS: Record<string, { title: string; body: string }> = {
  terms: {
    title: 'Terms & Conditions',
    body: `These terms govern your use of the ROOTSLOCKER website, customer account and services. By creating an account or placing a request you agree to them. If you do not agree, please do not use the service.

## 1. Who we are
ROOTSLOCKER is operated by **{{legalName}}**, {{registeredAddress}} ("ROOTSLOCKER", "we", "us"). We help people outside India buy from Indian sellers, receive and store those purchases at our India hub, combine them and ship them internationally. We also deliver gift hampers within India and abroad.

## 2. Our services
- **India locker:** a personal locker ID and our India hub address, which you use when buying from Indian sellers.
- **Personal shopping:** we purchase items on your behalf after you approve and pay a quotation.
- **Consolidation and repacking:** we combine items in your locker into fewer parcels to reduce shipping cost.
- **International shipping:** we hand your parcel to a carrier for delivery to your address abroad.
- **ROOTSLOCKER Shop and gift hampers:** products and hampers sold by us, delivered to your locker or directly to a recipient.

Service-specific terms also apply: [Personal Shopping Terms](/legal/personal-shopping-terms/), [Locker Terms](/legal/locker-terms/), [Shipping Policy](/legal/shipping-policy/), [Refund Policy](/legal/refund-policy/) and [Cancellation Policy](/legal/cancellation-policy/).

## 3. Your account
- You must be at least 18 years old and able to enter into a binding contract.
- The details you give us — name, email, phone and delivery address — must be accurate and kept up to date. Customs clearance and delivery depend on them.
- You are responsible for keeping your password safe and for all activity on your account. Tell us immediately at {{supportEmail}} if you suspect unauthorised use.
- One locker per person. Lockers may not be resold or used to run a forwarding business for others without our written agreement.

## 4. Quotations and prices
- Shopping requests, shipments and international gift orders are priced by **quotation**. A quotation lists every charge — product cost, service fee, handling, packaging, shipping and any other item — and is valid for {{quotationValidityDays}} days.
- Our standard fees are published on the [Pricing](/pricing/) page. Quotations may be shown in your local currency; the exchange rate is fixed on the quotation at the time it is issued.
- We only act after you approve and pay the quotation. If something changes before we act — for example a seller raises a price — we will send a revised quotation and will not proceed without your approval.

## 5. Payment
Payments are processed by our payment partners. We do not store your full card details. Your bank or card issuer may charge currency conversion or international transaction fees; these are outside our control.

## 6. Customs, duties and taxes
You (or your recipient) are the importer of the goods in the destination country. Import duties, taxes and clearance charges are set by that country and are **not included** in our prices unless a quotation states otherwise. See [Customs & Duties](/legal/customs-duties/).

## 7. Prohibited and restricted items
You must not ask us to buy, receive, store or ship anything that is illegal, dangerous, or prohibited by Indian export rules, carrier rules or the laws of the destination country. See [Restricted Products](/legal/restricted-products/). We may refuse, hold, return or lawfully dispose of such items, and we may be required to report them to the authorities.

## 8. Inspection
We open and inspect items that arrive at our hub to record their condition, confirm what they are and check that they can be shipped. We photograph items for your locker. We do not test whether items work, and inspection is not a guarantee of quality or authenticity.

## 9. Our liability
- We take reasonable care of items while they are in our possession.
- For loss or damage while an item is at our hub, our liability is limited to the value you paid for the item as shown on the purchase invoice.
- Once a parcel is handed to a carrier, loss or damage in transit is handled under the carrier's terms and any shipping protection you bought. We will lodge and pursue the claim with you.
- We are not liable for delays or losses caused by customs authorities, carriers, sellers, strikes, natural events, pandemics, government action or other causes beyond our reasonable control.
- We are not liable for indirect or consequential loss. Nothing in these terms limits liability that cannot be limited under applicable law.

## 10. Suspension and termination
You may close your account at any time once there are no items, open orders or unpaid charges on it. We may suspend or close an account that breaches these terms, is used for fraud or prohibited goods, or has charges that remain unpaid.

## 11. Intellectual property
The ROOTSLOCKER name, logo, website content and software belong to us or our licensors. You may not copy or reuse them without permission.

## 12. Changes to these terms
We may update these terms from time to time. The date at the top of this page shows the latest version. Material changes will be notified by email or in your account. Orders already paid are governed by the terms in force when you paid.

## 13. Governing law and disputes
These terms are governed by the laws of India. Courts at **{{jurisdiction}}** have exclusive jurisdiction, without affecting any right you have as a consumer to bring proceedings where you live.

## 14. Grievance officer and contact
Questions: {{supportEmail}}. Complaints are handled by our Grievance Officer, **{{grievanceOfficerName}}**, at {{grievanceOfficerEmail}}. We acknowledge complaints within 48 hours and aim to resolve them within 30 days.`,
  },

  privacy: {
    title: 'Privacy Policy',
    body: `This policy explains what personal data **{{legalName}}** ("ROOTSLOCKER") collects, why, and the choices you have. We process personal data in accordance with India's Digital Personal Data Protection Act, 2023 and the Information Technology Act, 2000, and — where they apply to you — the data protection laws of the country you live in.

## What we collect
- **Account data:** name, email address, phone number, country, preferred currency and password (stored by our identity provider in hashed form — we never see it).
- **Addresses:** your delivery addresses and, for gift orders, the recipient's name, address and phone number.
- **Orders and items:** shopping requests, product links, seller invoices, item photos, weights and dimensions, shipment and tracking details.
- **Payments:** amounts, currency and payment status. Card details are handled by our payment partners and are not stored by us.
- **Customs data:** information needed for export and import, such as item descriptions, values and, where a destination requires it, an identity or tax number.
- **Support:** messages you send us and our replies.
- **Technical data:** IP address, device and browser information and security logs, used to protect the service.

## Why we use it
- To provide the service: create your locker, buy, receive, store, pack and ship items, and deliver gifts.
- To communicate with you about orders, quotations, payments and storage deadlines.
- To meet legal obligations, including tax, export, customs and accounting records.
- To prevent fraud and abuse and to keep the service secure.
- With your consent, to send you offers and festival collections. You can withdraw consent at any time using the link in any marketing email or in your account.

## Who we share it with
We share only what is needed:
- **Carriers and customs brokers** to transport and clear your parcels, including in the destination country.
- **Sellers** when we buy on your behalf (your locker address, not your home address).
- **Payment partners** to process payments.
- **Cloud and email providers** that host our systems and send messages on our behalf, under contracts that require them to protect your data.
- **Authorities** where the law requires it.

We do not sell your personal data.

## International transfers
Because we ship internationally, some data (for example your delivery address and the parcel's contents) must travel with your parcel to the destination country and to carriers operating there. Our systems are hosted with a major cloud provider with appropriate safeguards.

## How long we keep it
Account data is kept while your account is open. Order, invoice and customs records are kept for as long as Indian tax and customs law requires (generally eight years). Item photos are deleted after the item has been delivered and any claim period has passed. Security logs are kept for a limited period.

## Your rights
You may ask to access, correct or erase your personal data, withdraw consent, and nominate someone to exercise your rights if you are unable to. Some data must be kept to meet legal obligations even after you close your account. To exercise your rights, email {{grievanceOfficerEmail}}.

## Security
We use encryption in transit and at rest, access controls with multi-factor authentication for staff, and audit logging of administrative actions. No system is completely secure; we will notify you and the authorities of a personal data breach as the law requires.

## Cookies
We use only the cookies and local storage needed to keep you signed in, remember your preferences (such as language and currency) and protect the service. We do not use third-party advertising cookies.

## Children
Our services are for adults. We do not knowingly collect personal data from children.

## Contact and grievances
Grievance Officer: **{{grievanceOfficerName}}**, {{grievanceOfficerEmail}}, {{legalName}}, {{registeredAddress}}. If you are not satisfied with our response, you may complain to the Data Protection Board of India or your local data protection authority.

See also the [Data Processing & Privacy Notice](/legal/data-processing/).`,
  },

  'shipping-policy': {
    title: 'Shipping Policy',
    body: `## Where we ship
We ship from our India hub to the countries listed in your account's country selector. Some items cannot be sent to some countries — see [Restricted Products](/legal/restricted-products/).

## Carriers and service levels
We work with international express couriers and postal services. When you request a shipment you choose from the options available for your parcel and destination, each with its price and estimated delivery time.

## How shipping is priced
Carriers charge by **chargeable weight** — the greater of the actual weight and the volumetric weight (length × width × height in cm ÷ 5,000). Good packing keeps volumetric weight down, which is why consolidating and repacking can save money. The price is confirmed on a quotation before you pay.

## Consolidation and packing
You may combine any items in your locker into one shipment. We remove excess packaging where safe to do so, pack fragile items with protective material and seal parcels with tamper-evident tape. Packaging is charged at {{packagingFee}} per shipment and optional repacking at {{repackFee}}.

## Dispatch times
Once a shipment is paid, we usually pack and hand it to the carrier within 2 business days. Festival periods and customs checks can add time.

## Delivery estimates
Delivery times shown are the carrier's estimates, not guarantees. Customs clearance, public holidays, weather and remote locations can cause delays.

## Tracking
Every shipment has a tracking number, shown in your account with its timeline. We email you when your parcel is dispatched.

## Customs documents
We prepare a commercial invoice using the item descriptions and values from purchase invoices. We will not under-declare values or mis-describe items. Duties and taxes are payable by the recipient — see [Customs & Duties](/legal/customs-duties/).

## Delivery problems
- If the carrier cannot deliver because the address is wrong or incomplete, or the recipient refuses the parcel or does not pay duties, any return, re-delivery or storage charges are payable by you.
- Please inspect your parcel on delivery. Report visible damage to the carrier and to us within **48 hours** with photos of the outer box, packaging and items. We will lodge the claim with the carrier.
- Claims are settled under the carrier's terms, up to the declared value, and any shipping protection you bought.

## Gift hamper delivery
Hampers delivered within India are sent by domestic courier, typically within {{giftLocalDeliveryDays}} business days after dispatch. International hamper deliveries are quoted per destination after an eligibility check. Please order at least {{giftMinLeadDays}} days before the date you want the hamper delivered.`,
  },

  'refund-policy': {
    title: 'Refund Policy',
    body: `## Personal shopping
- **Before we purchase:** if you cancel a paid shopping request before we buy the item, we refund the full amount you paid.
- **Item unavailable:** if a seller cannot supply an item, we refund its product cost and the service fee for that item.
- **After we purchase:** the service fee is earned once we have bought the item. We can help you return the item to the seller if the seller's return policy allows it; the product refund depends on the seller, and return postage within India is charged at cost.

## Items that arrive damaged or wrong at our hub
We photograph items on arrival. If an item arrives damaged or is not what was ordered, we will tell you and, for personal-shopping orders, contact the seller for a replacement or refund on your behalf.

## Shipping charges
Shipping charges are refunded in full if we cancel a paid shipment before it is handed to the carrier. Once a parcel is with the carrier, shipping charges are not refundable. For loss or damage in transit, see the claims section of the [Shipping Policy](/legal/shipping-policy/).

## ROOTSLOCKER Shop and gift hampers
- Food, sweets and perishable products cannot be returned for hygiene reasons unless they arrive damaged, defective or expired.
- If a Shop product or hamper arrives damaged or incorrect, tell us within **48 hours** of delivery with photos. We will replace it or refund it.
- Cancellations of gift orders are covered by the [Cancellation Policy](/legal/cancellation-policy/).

## Fees that are not refundable
Storage fees for days already used, handling fees for items already received and processed, and customs duties or taxes paid to authorities are not refundable by us.

## How refunds are paid
Refunds go back to the original payment method, in the currency you paid. We start the refund within 3 business days of approving it; your bank may take a further 5–10 business days. Exchange-rate differences and bank charges are outside our control.

## Questions
Email {{supportEmail}} with your order or shipment number.`,
  },

  'cancellation-policy': {
    title: 'Cancellation Policy',
    body: `## Shopping requests
- You may cancel a request free of charge at any time before you pay the quotation.
- After payment, you may cancel until we have purchased the item and receive a full refund. Once we have purchased, the [Refund Policy](/legal/refund-policy/) applies.

## Quotations
Quotations expire after {{quotationValidityDays}} days. An expired quotation is cancelled automatically; you can request a new one.

## Shipments
You may cancel a shipment request until the parcel has been packed. After packing, cancellation may incur the packaging charge. After the parcel is handed to the carrier, it cannot be cancelled.

## ROOTSLOCKER Shop orders
You may cancel a Shop order before it is dispatched to your locker for a full refund.

## Gift hampers
- You may cancel a gift order before it is prepared for dispatch for a full refund.
- Once the hamper has been prepared or dispatched, it cannot be cancelled because food products cannot be resold.
- You may change the delivery date or gift message before dispatch by contacting us at {{supportEmail}}.

## Cancellation by us
We may cancel an order if an item is unavailable, cannot be shipped lawfully to the destination, or if we suspect fraud. You will receive a full refund of anything you paid for the cancelled part of the order.`,
  },

  'restricted-products': {
    title: 'Restricted Products',
    body: `Rules on what can be exported from India and imported into your country change often and differ by carrier. We check every item before shipping, and an item marked as restricted in your locker or in the Shop cannot be shipped until it has been verified. The lists below are guidance, not a complete list.

## Never shipped
- Weapons, ammunition, replicas and parts, including knives classed as weapons in the destination.
- Explosives, fireworks and crackers, including festival crackers.
- Narcotics, controlled substances and prescription medicines without the required documents.
- Flammable items: petrol, lighter fluid, paint thinners, matches and gas lighters.
- Cash, coins, cheques, bullion, precious stones and loose gold or silver.
- Counterfeit or pirated goods.
- Live animals, plants, seeds and soil.
- Wildlife products, ivory, and items made from protected species.
- Antiques over 100 years old and items restricted by Indian export law.
- Anything illegal in India or the destination country.

## Restricted — may ship with conditions
- **Food:** packaged, sealed, commercially labelled foods with a clear ingredients list and expiry date usually ship to most countries. Homemade food, fresh fruit and vegetables, meat, fish, eggs and many dairy products are usually not accepted. Some countries (for example Australia and New Zealand) have strict biosecurity rules.
- **Sweets and perishables:** only by express service, to countries that accept them, with enough shelf life for the journey.
- **Liquids, oils and ghee:** in sealed, leak-proof containers, within carrier quantity limits.
- **Perfumes, attars and nail polish:** contain alcohol or solvents and are classed as dangerous goods by most carriers; accepted only by specific services in small quantities.
- **Batteries and electronics:** lithium batteries only when installed in the device, within carrier limits. Power banks and loose batteries are generally not accepted.
- **Ayurvedic, herbal and homeopathic products:** accepted by some countries in personal-use quantities; some need a prescription or import permit.
- **Cosmetics:** personal-use quantities; aerosols are not accepted.
- **Jewellery:** imitation jewellery ships normally; gold and silver jewellery may need export documentation and higher insurance.

## Country-specific rules
Your destination's customs authority decides what is admitted. Where we know a country blocks a category, items in that category are marked as not shippable to that country in your account. If you are unsure about an item, ask us at {{supportEmail}} before buying.

## What happens to prohibited items
If a prohibited item arrives at our hub we will tell you. You can have it returned to a seller or an address in India at your cost. Items that are illegal to hold may be handed to the authorities. Items not collected or returned within 30 days may be disposed of.`,
  },

  'customs-duties': {
    title: 'Customs & Duties',
    body: `## Who pays
Import duties, taxes (such as VAT, GST or sales tax) and clearance fees are charged by the destination country and are payable by the recipient, usually to the carrier before or at delivery. They are **not included** in ROOTSLOCKER prices unless a quotation says so.

## How duties are calculated
Duties are generally based on the declared value of the goods, shipping cost, the type of item (its tariff classification) and the country's duty-free threshold. Each country sets its own rules, and a carrier may add a handling or disbursement fee.

## Declared values
We declare the actual price paid, taken from the purchase invoice, together with a clear description of each item. We cannot declare items as gifts when they are purchases, or declare a lower value. Incorrect declarations can lead to fines, seizure or delay, and are a criminal offence in many countries.

## Documents
We prepare a commercial invoice for every international shipment. Some countries require the recipient's identity or tax number for clearance (for example, a personal customs code in Korea or a tax number in Brazil). Add it to your address in your account when asked.

## Delays and inspections
Customs may inspect, hold or request more information about a parcel. We will help you with any documents we can provide. Delays caused by customs are outside our control.

## Refused or unpaid parcels
If duties are not paid or the parcel is refused, the carrier may return it to India, abandon it or destroy it. Return shipping and any charges raised by the carrier are payable by you.

## Gift hampers abroad
For international gift orders we tell you before payment whether duties are expected to be charged to the recipient.`,
  },

  'personal-shopping-terms': {
    title: 'Personal Shopping Terms',
    body: `## How it works
- You submit a request with product links or descriptions, quantities and any preferences (size, colour, alternatives).
- We check availability, price and whether the items can be shipped to your country, then send a quotation.
- You approve and pay the quotation. We then buy the items as your agent and have them delivered to your locker.

## Fees
Our service fee is **{{personalShoppingFeePct}}%** of the product value, with a minimum of {{minimumServiceFee}} per request. A handling fee of {{handlingFee}} applies to each item received into your locker. All charges are shown on the quotation.

## Price changes
Seller prices, stock and delivery charges can change. If the price we would pay is higher than the quoted price, we will send a revised quotation and will not buy without your approval. If it is lower, we refund the difference.

## Buying on your behalf
We buy as your agent from sellers you choose or approve. The contract of sale is with the seller, and the seller's warranty, return and quality terms apply. We choose reputable sellers where you leave the choice to us, but we cannot guarantee the quality, authenticity, fit or performance of third-party products.

## Checks and restrictions
We will not buy items that cannot legally be exported from India, cannot be shipped to your country, or appear counterfeit. If we find a problem after quoting, we will tell you and refund the affected items.

## Returns and exchanges
If an item arrives wrong or damaged, we will contact the seller on your behalf. Returns depend on the seller's policy and time limits; return postage within India is charged at cost. See the [Refund Policy](/legal/refund-policy/).

## Invoices
Seller invoices are stored in your account and used for customs declarations.`,
  },

  'locker-terms': {
    title: 'Locker Terms',
    body: `## Your locker
Every account receives a free India locker with a unique locker ID. When you buy from Indian sellers, use our India hub address and **include your locker ID** in the address, exactly as shown in your account. Parcels without a locker ID may be delayed or returned.

## Receiving items
When a parcel arrives we match it to your locker, record its weight and dimensions, inspect and photograph the contents and add it to your locker. A handling fee of {{handlingFee}} applies per item received. You can register expected parcels in advance so we recognise them faster.

## Storage
- Each item is stored free for **{{freeStorageDays}} days** from the day it is received.
- After that, storage is charged at {{storageFeePerDay}} per item per day.
- We email you before the free period ends.

## Unclaimed and abandoned items
If storage charges remain unpaid for 60 days after the free period ends, and we have sent you at least two reminders, the items may be treated as abandoned. We may then sell, donate or dispose of them to recover our costs, as permitted by law.

## Prohibited items
Do not send items listed as never-shipped in [Restricted Products](/legal/restricted-products/) to your locker. We may refuse, return or hand such items to the authorities.

## Seller refused or returned parcels
We cannot accept parcels that require payment on delivery (cash on delivery) or that arrive visibly damaged; these are refused and returned to the seller. Please pay sellers in full online.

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
    minimumServiceFee: inr(config.minimumServiceFeeInr),
    handlingFee: inr(config.handlingFeeInr),
    packagingFee: inr(config.packagingFeeInr),
    repackFee: inr(config.repackFeeInr),
    freeStorageDays: String(config.freeStorageDays),
    storageFeePerDay: inr(config.storageFeePerDayInr),
    quotationValidityDays: String(config.quotationValidityDays),
    giftMinLeadDays: String(config.giftMinLeadDays),
    giftLocalDeliveryFee: inr(config.giftLocalDeliveryFeeInr),
    giftLocalDeliveryDays: `${config.giftLocalDeliveryDays.min}–${config.giftLocalDeliveryDays.max}`,
  };
}

/** Replaces known {{placeholders}}; unknown ones are left visible so mistakes are noticed. */
export function fillPlaceholders(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{(\w+)\}\}/g, (match, name: string) => values[name] ?? match);
}
