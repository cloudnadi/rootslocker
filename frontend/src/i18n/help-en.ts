/** Account → Help. Short answers with a link to the place in the account where the customer acts. */
const helpEn = {
  title: 'Help',
  intro: 'Quick answers about your locker, shipments and what can be shipped. If you cannot find it here, contact support.',
  quickTitle: 'Start here',
  quick: [
    { title: 'What can’t I ship?', text: 'Prohibited and restricted items, with the rules for food, medicines and batteries.', href: '/prohibited-items/', cta: 'Read the list' },
    { title: 'Check an item', text: 'Add products to your shopping list and we check each one for your country.', href: '/account/shopping-list/', cta: 'Open shopping list' },
    { title: 'Ask support', text: 'Open a ticket and we will reply by email.', href: '/account/support/new/', cta: 'New ticket' },
  ],
  topicsTitle: 'Common questions',
  groups: [
    {
      title: 'Your locker',
      items: [
        { q: 'Where is my India address?', a: 'Your locker address and locker ID are on your My Locker page. Use them as the delivery address when you shop on Indian websites.', link: { label: 'Open My Locker', href: '/account/locker/' } },
        { q: 'How do I tell you a package is coming?', a: 'Register it as an expected package with the seller, order number and tracking number. We match it when it arrives, and you can check the item against the shipping rules at the same time.', link: { label: 'Register an expected package', href: '/account/packages/new/' } },
        { q: 'What happens when my parcel arrives?', a: 'We photograph every parcel on arrival and add it to your locker. You get an email and can see the photos on the item page.', link: { label: 'See my items', href: '/account/locker/' } },
        { q: 'How long can you store my items?', a: 'Each item is stored free for 30 days. After that, storage is ₹75 per day for your whole locker, however many items are in it. We remind you before the free period ends.', link: { label: 'See storage dates', href: '/account/locker/' } },
      ],
    },
    {
      title: 'Shipping',
      items: [
        { q: 'How do I ship items from my locker?', a: 'Choose the items to ship together, pick the delivery address and we prepare a quotation. You pay only after you approve it.', link: { label: 'Start a shipment', href: '/account/shipments/new/' } },
        { q: 'Will combining parcels save me money?', a: 'Combining parcels often lowers the total, but not always. We show you the price before you decide.', link: { label: 'Start a shipment', href: '/account/shipments/new/' } },
        { q: 'Where can I see a quotation or pay?', a: 'Quotations waiting for you are listed under Quotations. Once you approve one, you pay from Payments.', link: { label: 'Open Quotations', href: '/account/quotations/' } },
        { q: 'What if something arrives damaged or missing?', a: 'Report visible damage within 48 hours of delivery and missing items within 7 days, with photos, and a video of opening the parcel if you have one. Open a support ticket and choose the matching category.', link: { label: 'Report a problem', href: '/account/support/new/' } },
      ],
    },
    {
      title: 'Shopping and gifts',
      items: [
        { q: 'Can you buy something for me?', a: 'Yes. Send a shopping request with links, sizes and your budget. We send a quotation, and nothing is bought without your approval.', link: { label: 'Start a shopping request', href: '/account/shopping-requests/new/' } },
        { q: 'Can I send a gift?', a: 'Gifts are sent from the Gifts page. Choose a hamper if any are on sale, or tell us what you have in mind.', link: { label: 'Open Gifts', href: '/account/gifts/' } },
      ],
    },
    {
      title: 'What can be shipped',
      items: [
        { q: 'Can I ship food, medicines or batteries?', a: 'Sometimes, with conditions. Power banks and loose batteries cannot be shipped at all. The list explains each case, and the shopping list checks your items for your country.', link: { label: 'Prohibited and restricted items', href: '/prohibited-items/' } },
      ],
    },
  ],
  prohibitedHint: 'Not sure the item can be shipped?',
  prohibitedLink: 'See what can’t be shipped',
  contactTitle: 'Still need help?',
  contactReply: 'We reply {{reply}}. Support hours: {{hours}}.',
  contactWhatsapp: 'Chat on WhatsApp',
  contactTicket: 'Open a support ticket',
} as const;

export default helpEn;
