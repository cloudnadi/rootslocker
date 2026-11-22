/**
 * "Prohibited and restricted items" page copy. The lists follow the Restricted Products policy
 * (backend/src/services/legal-defaults.ts) and the "Can I ship this?" rules; keep them in step.
 */
const prohibitedEn = {
  metaTitle: 'Prohibited and restricted items: what you can’t ship from India | RootsLocker',
  metaDescription:
    'Which items can’t be shipped from India, which ship only with conditions, and how to check an item before you buy. Food, medicines, batteries, jewellery, perfumes and more.',
  eyebrow: 'Shipping rules',
  title: 'What you can’t ship from India',
  intro:
    'Every parcel has to pass three sets of rules: India’s export rules, the customs rules of the country it is going to, and the carrier’s own rules. Some items are never shipped. Others ship only under conditions. This page explains both, so you know before you buy.',
  updated: 'These lists are guidance, not a complete legal list, and rules change. We check every item before we ship it. The formal terms are in our Restricted Products Policy, which includes this page.',
  checkTitle: 'Not sure about an item?',
  checkText: 'Type its name or paste a link and we will check it against India’s export rules, your country’s customs rules and our carriers’ rules.',
  checkCta: 'Check an item',
  summary: [
    { title: 'Never shipped', text: 'Prohibited items cannot be sent to any country by anyone we work with.', href: '#never-shipped' },
    { title: 'Shipped with conditions', text: 'Restricted items need a certain packing, quantity, paperwork or carrier service.', href: '#with-conditions' },
    { title: 'Depends on the country', text: 'Customs in each country decide what is allowed in. We show the result for yours.', href: '#by-country' },
  ],
  neverTitle: 'Items we never ship',
  neverIntro: 'If an item is in one of these groups, we cannot ship it to any destination.',
  never: [
    {
      title: 'Weapons and explosives',
      items: ['Weapons, firearms, ammunition and military equipment, including replicas and parts', 'Explosives, fireworks and crackers, including festival crackers'],
    },
    {
      title: 'Dangerous goods',
      items: [
        'Flammable liquids and solids, such as petrol, lighter fluid, matches and lighters',
        'Compressed or flammable gases, and aerosol cans',
        'Toxic, infectious, radioactive and corrosive materials, including batteries containing acid',
        'Dry ice and strong magnets',
        'Paints, glues, adhesives, chemicals and unlabelled loose powders (sealed, labelled food powders such as spice powders are fine — see below)',
        'Machinery or parts containing oil, grease or fuel',
      ],
    },
    {
      title: 'Money and identity documents',
      items: ['Cash, coins, bearer cheques and drafts', 'Passports and identity documents', 'Bank, credit and gift cards, and SIM cards'],
    },
    {
      title: 'Precious items',
      items: ['Gold, silver and platinum items', 'Precious and semi-precious stones, and jewellery made from them'],
    },
    {
      title: 'Illegal and counterfeit goods',
      items: ['Counterfeit, pirated or stolen goods', 'Narcotics and controlled substances', 'Obscene or pornographic material, and anything prohibited under Indian postal law', 'Anything illegal in India or in the destination country'],
    },
    {
      title: 'Living things and protected goods',
      items: ['Live animals, plants, seeds and soil', 'Wildlife products, ivory and items made from protected species', 'Antiques over 100 years old and other items whose export from India is restricted'],
    },
  ],
  conditionsTitle: 'Items that ship only with conditions',
  conditionsIntro: 'These can usually be shipped, but not always, and not to every country. The detail below is what we need from you.',
  conditionsHead: ['Item', 'What applies'],
  conditions: [
    { item: 'Packaged food', rule: 'Sealed, commercially labelled products with an ingredients list and an expiry date usually ship to most countries.' },
    { item: 'Spice powders and masalas', rule: 'Accepted when factory-sealed and commercially labelled (for example MDH, Everest or Eastern packs). Loose or home-ground powders are not accepted.' },
    { item: 'Homemade food', rule: 'Accepted by some countries only. It must be sealed, labelled with its contents, and have at least three weeks of shelf life. Not accepted for Australia or New Zealand.' },
    { item: 'Sweets, pickles and perishables', rule: 'Express service only, to countries that accept them, with enough shelf life for the journey. Fresh fruit and vegetables, meat, fish and eggs are not accepted.' },
    { item: 'Dairy', rule: 'Ghee, milk powder and chocolate are accepted by many countries. Ghee must be in a factory-sealed container of up to 1 litre. Most other dairy products are not accepted.' },
    { item: 'Liquids and oils', rule: 'Branded, factory-sealed, leak-proof containers of up to 1 litre each (ghee and cooking oil included). The carrier may limit the number of bottles per shipment.' },
    { item: 'Cosmetics and toiletries', rule: 'Personal-use quantities of creams, gels, shampoos and similar products. Aerosols are not accepted.' },
    { item: 'Perfumes and attars', rule: 'Those containing alcohol are dangerous goods. We ship them only where a carrier offers a dangerous-goods service to the destination; otherwise they cannot be sent.' },
    { item: 'Medicines', rule: 'See the medicines section below. Prescription medicines need a valid prescription in the patient’s name.' },
    { item: 'Electronics and mobile phones', rule: 'Lithium batteries are accepted only when installed in the device, within carrier limits. Power banks and loose batteries are not accepted. Erase your data from used devices first.' },
    { item: 'Imitation and fashion jewellery', rule: 'Accepted with a purchase invoice.' },
    { item: 'Incense and agarbatti', rule: 'Generally accepted. Some countries inspect them on arrival, so allow a little extra time.' },
    { item: 'Used items', rule: 'Accepted when clean, in a condition the destination allows, and declared at a fair value.' },
  ],
  medicinesTitle: 'Medicines',
  medicines: [
    'Prescription medicines ship only with a valid prescription issued in the name of the patient who will receive them, and in quantities for personal use.',
    'One shipment can hold medicines for one patient only, packed separately from other goods.',
    'Ayurvedic, herbal and homeopathic products are accepted by many countries in personal-use quantities. Some forms, such as tablets or capsules, or some ingredients may be refused.',
    'You are responsible for checking that your country allows the import. We do not give medical advice.',
  ],
  countryTitle: 'Why the answer depends on the country',
  countryText:
    'Your destination’s customs authority decides what is admitted, and it can be different for {{destinations}}. Where we know a country blocks a category, we mark the item as not shippable to that country. The checker shows the result for your destination and which rule decided it: India’s export rules, the destination’s customs rules, or our carriers’ rules.',
  layers: [
    { title: 'India export', text: 'What may leave India, and in what quantity.' },
    { title: 'Destination customs', text: 'What your country lets in, and what duty applies.' },
    { title: 'Carrier rules', text: 'What the airline and courier will carry, such as batteries and liquids.' },
  ],
  afterTitle: 'If a prohibited item arrives at our hub',
  afterText: 'We will not ship it, and we will tell you. The Restricted Products Policy explains what happens next: returning it to the seller, sending it to an address in India, or handing it to the authorities where the law requires.',
  faqTitle: 'Common questions',
  faq: [
    { q: 'Can I ship food from India?', a: 'Often yes. Sealed, packaged and labelled foods ship to many countries. Homemade and fresh food, meat, fish, eggs and most dairy usually cannot be sent, and some countries accept none of them. Check the item for your country first.' },
    { q: 'Can I ship a power bank or a loose battery?', a: 'No. Carriers do not accept power banks or loose lithium batteries. A lithium battery inside a device, such as a phone or laptop, is accepted within carrier limits.' },
    { q: 'Can I send medicines?', a: 'Only with a valid prescription in the name of the person receiving them, in personal-use quantities, one patient per shipment, and where the destination country allows it.' },
    { q: 'Can I ship gold or silver jewellery?', a: 'No. We do not ship gold, silver or platinum items, or jewellery made with precious or semi-precious stones. Imitation and fashion jewellery can be shipped with a purchase invoice.' },
    { q: 'Can I ship perfume or attar?', a: 'Only where a carrier offers a dangerous-goods service to your country, because perfumes that contain alcohol are dangerous goods. Otherwise they cannot be sent.' },
    { q: 'What happens if I buy something that can’t be shipped?', a: 'We will tell you before we ship it. Check an item before you buy, or ask us on WhatsApp. If it has already reached our hub, you can have it returned to the seller or sent to an address in India.' },
    { q: 'Who decides what is allowed?', a: 'Three parties: India’s export rules, the customs authority of the destination country, and the carrier. An item has to pass all three.' },
  ],
  linksTitle: 'More to read',
  links: [
    { label: 'Restricted Products Policy (the formal terms)', href: '/legal/restricted-products/' },
    { label: 'Customs & Duties', href: '/legal/customs-duties/' },
    { label: 'Shipping Policy', href: '/legal/shipping-policy/' },
    { label: 'Contact us', href: '/contact/' },
  ],
} as const;

export default prohibitedEn;
