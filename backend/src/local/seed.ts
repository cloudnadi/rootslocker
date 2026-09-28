/**
 * ============================================================================
 *  LOCAL DEVELOPMENT SEED DATA — SAMPLE VALUES, NOT REAL PRICES OR ADDRESSES
 * ============================================================================
 * Populates the in-memory store so every screen can be explored locally.
 * Never imported by Lambda handlers.
 */
import type { ContentPage, PlatformConfig, Product } from '@rootslocker/shared';
import type { AdminActor, Deps } from '../services/context';
import { ensureProfile, createAddress } from '../services/profile';
import { receivePackage, registerExpectedPackage, adminUpdateItem } from '../services/locker';
import { createShoppingRequest } from '../services/shopping';
import { createProduct, upsertCategory } from '../services/catalog';
import { upsertContent, MANAGED_SLUGS } from '../services/content';
import { updateConfig } from '../services/config';

export const LOCAL_PERSONAS = [
  { sub: 'local-customer-1', email: 'aiko.menon@example.com', name: 'Aiko Menon', groups: [], kind: 'customer' },
  { sub: 'local-customer-2', email: 'rahul.nair@example.com', name: 'Rahul Nair', groups: [], kind: 'customer' },
  { sub: 'local-admin-super', email: 'super@rootslocker.local', name: 'Super Admin', groups: ['SUPER_ADMIN'], kind: 'admin' },
  { sub: 'local-admin-ops', email: 'ops@rootslocker.local', name: 'Operations', groups: ['OPERATIONS'], kind: 'admin' },
  { sub: 'local-admin-shopper', email: 'shopper@rootslocker.local', name: 'Shopping Agent', groups: ['SHOPPING_AGENT'], kind: 'admin' },
  { sub: 'local-admin-finance', email: 'finance@rootslocker.local', name: 'Finance', groups: ['FINANCE'], kind: 'admin' },
  { sub: 'local-admin-content', email: 'content@rootslocker.local', name: 'Content Manager', groups: ['CONTENT_MANAGER'], kind: 'admin' },
  { sub: 'local-admin-support', email: 'support@rootslocker.local', name: 'Support', groups: ['SUPPORT'], kind: 'admin' },
] as const;

const seedAdmin: AdminActor = { type: 'ADMIN', id: 'local-admin-super', email: 'super@rootslocker.local' };

const SAMPLE_CONFIG: Partial<PlatformConfig> = {
  exchangeRates: { JPY: 0.58, USD: 84, GBP: 106, EUR: 91, AUD: 55, SGD: 62, AED: 22.9 },
  carriers: [
    {
      code: 'DHL', name: 'DHL Express (SAMPLE RATES)', enabled: true, volumetricDivisor: 5000,
      serviceLevels: [{ code: 'EXPRESS', name: 'Express Worldwide' }],
      rateCard: [
        { zone: 'ASIA', countries: ['JP', 'SG'], baseInr: 180000, perKgInr: 90000, estimatedDays: { min: 3, max: 5 } },
        { zone: 'WEST', countries: ['US', 'GB', 'DE', 'FR', 'NL', 'IE', 'CA'], baseInr: 250000, perKgInr: 120000, estimatedDays: { min: 4, max: 7 } },
      ],
    },
    {
      code: 'INDIA_POST', name: 'India Post EMS (SAMPLE RATES)', enabled: true, volumetricDivisor: 5000,
      serviceLevels: [{ code: 'EMS', name: 'EMS Speed Post' }],
      rateCard: [{ zone: 'ALL', countries: ['JP', 'SG', 'US', 'GB', 'AU', 'AE'], baseInr: 90000, perKgInr: 60000, estimatedDays: { min: 7, max: 14 } }],
    },
    { code: 'FEDEX', name: 'FedEx', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'IP', name: 'International Priority' }], rateCard: [] },
    { code: 'UPS', name: 'UPS', enabled: false, volumetricDivisor: 5000, serviceLevels: [{ code: 'SAVER', name: 'Worldwide Saver' }], rateCard: [] },
  ],
  countryRestrictions: { AU: ['PERISHABLE', 'FOOD'] },
  warehouse: {
    id: 'IN-01', name: 'ROOTSLOCKER India Hub (SAMPLE)', line1: 'Sample Building, 1st Floor', line2: 'Sample Road',
    city: 'Kochi', state: 'Kerala', pin: '682001', country: 'India', phone: '+91 00000 00000',
  },
};

const PRODUCTS: Array<Omit<Product, 'id' | 'createdAt' | 'updatedAt' | 'version'>> = [
  { slug: 'kerala-banana-chips', name: 'Kerala Banana Chips (SAMPLE)', description: 'Thin, crisp banana chips fried in coconut oil.', categorySlugs: ['snacks'], collectionSlugs: ['kerala-collection', 'onam'], origin: 'Kerala, India', ingredients: 'Raw banana, coconut oil, salt', weightGrams: 400, priceInr: 34900, stock: 40, status: 'PUBLISHED', imageKeys: [], restrictionFlags: ['FOOD'], shippingEligibility: 'ALLOWED', allowedCountries: ['JP', 'US', 'GB', 'SG', 'AE'] },
  { slug: 'diwali-sweets-box', name: 'Diwali Sweets Box (SAMPLE)', description: 'Assorted festive sweets, freshly packed.', categorySlugs: ['indian-sweets'], collectionSlugs: ['diwali'], origin: 'India', ingredients: 'Milk solids, sugar, ghee, nuts', weightGrams: 1000, priceInr: 129900, stock: 12, status: 'PUBLISHED', imageKeys: [], restrictionFlags: ['FOOD', 'PERISHABLE'], shippingEligibility: 'RESTRICTED', allowedCountries: ['JP', 'SG', 'AE'] },
  { slug: 'kasavu-set-mundu', name: 'Kasavu Set Mundu (SAMPLE)', description: 'Traditional Kerala handloom with golden border.', categorySlugs: ['fashion'], collectionSlugs: ['kerala-collection', 'onam'], origin: 'Balaramapuram, Kerala', weightGrams: 450, priceInr: 249900, stock: 8, status: 'PUBLISHED', imageKeys: [], restrictionFlags: [], shippingEligibility: 'ALLOWED', allowedCountries: [] },
  {
    slug: 'shubh-deepavali-hamper', name: 'Shubh Deepavali Gift Hamper (SAMPLE)', kind: 'HAMPER', occasions: ['DIWALI'],
    description: 'A little box of Indian happiness — festive sweets, roasted dry fruits and traditional diyas in a premium keepsake box.',
    hamperContents: [
      { name: 'Kaju Katli', quantity: '100 g' }, { name: 'Motichoor Ladoo', quantity: '2 pcs' }, { name: 'Besan Ladoo', quantity: '2 pcs' },
      { name: 'Roasted Cashews', quantity: '50 g' }, { name: 'Roasted Almonds', quantity: '50 g' },
      { name: 'Traditional Diyas & Tealights', quantity: '2 + 2' }, { name: 'Festive Greeting Card', quantity: '1' },
    ],
    categorySlugs: ['gifts'], collectionSlugs: ['diwali', 'gift-hampers'], origin: 'India', ingredients: 'Cashews, milk solids, sugar, gram flour, ghee, almonds',
    weightGrams: 1200, priceInr: 199900, stock: 25, status: 'PUBLISHED', imageKeys: [], restrictionFlags: ['FOOD', 'FRAGILE'],
    shippingEligibility: 'ALLOWED', allowedCountries: ['AE', 'SG', 'GB', 'US', 'JP', 'AU', 'CA', 'DE'], localDelivery: true, internationalDelivery: true,
  },
  {
    slug: 'onam-sadya-hamper', name: 'Onam Celebration Hamper (SAMPLE)', kind: 'HAMPER', occasions: ['ONAM'],
    description: 'Kerala favourites for Onam: banana chips, sharkara varatti, payasam mix and a kasavu-bordered greeting card.',
    hamperContents: [
      { name: 'Kerala Banana Chips', quantity: '200 g' }, { name: 'Sharkara Varatti', quantity: '200 g' },
      { name: 'Palada Payasam Mix', quantity: '1 pack' }, { name: 'Kasavu Greeting Card', quantity: '1' },
    ],
    categorySlugs: ['gifts'], collectionSlugs: ['onam', 'kerala-collection', 'gift-hampers'], origin: 'Kerala, India',
    weightGrams: 900, priceInr: 149900, stock: 15, status: 'PUBLISHED', imageKeys: [], restrictionFlags: ['FOOD'],
    shippingEligibility: 'ALLOWED', allowedCountries: ['AE', 'SG', 'GB', 'US'], localDelivery: true, internationalDelivery: true,
  },
  { slug: 'premium-dry-fruits-gift', name: 'Premium Dry Fruits Gift Box (SAMPLE)', description: 'Almonds, cashews and pistachios in a keepsake box.', categorySlugs: ['dry-fruits', 'gifts'], collectionSlugs: ['diwali', 'corporate-gifting'], origin: 'India', ingredients: 'Almonds, cashews, pistachios', weightGrams: 750, priceInr: 189900, stock: 0, status: 'OUT_OF_STOCK', imageKeys: [], restrictionFlags: ['FOOD'], shippingEligibility: 'UNVERIFIED', allowedCountries: [] },
];

const CATEGORIES = [
  ['diwali', 'Diwali', 'COLLECTION'], ['onam', 'Onam', 'COLLECTION'], ['indian-sweets', 'Indian Sweets', 'CATEGORY'],
  ['snacks', 'Snacks', 'CATEGORY'], ['dry-fruits', 'Dry Fruits', 'CATEGORY'], ['gifts', 'Gifts', 'CATEGORY'],
  ['fashion', 'Fashion', 'CATEGORY'], ['lifestyle', 'Lifestyle', 'CATEGORY'], ['kerala-collection', 'Kerala Collection', 'COLLECTION'],
  ['north-indian-collection', 'North Indian Collection', 'COLLECTION'], ['corporate-gifting', 'Corporate Gifting', 'COLLECTION'],
  ['gift-hampers', 'Gift Hampers', 'COLLECTION'],
] as const;

const LEGAL_TITLES: Record<string, string> = {
  terms: 'Terms & Conditions', privacy: 'Privacy Policy', 'shipping-policy': 'Shipping Policy', 'refund-policy': 'Refund Policy',
  'cancellation-policy': 'Cancellation Policy', 'restricted-products': 'Restricted Products', 'customs-duties': 'Customs & Duties',
  'personal-shopping-terms': 'Personal Shopping Terms', 'locker-terms': 'Locker Terms', 'data-processing': 'Data Processing & Privacy Notice',
};

export async function seedLocalData(deps: Deps) {
  await updateConfig(deps, { expectedVersion: 0, ...SAMPLE_CONFIG }, seedAdmin);

  for (const [slug, name, kind] of CATEGORIES) await upsertCategory(deps, { slug, name, kind }, seedAdmin);
  for (const p of PRODUCTS) await createProduct(deps, p, seedAdmin);

  for (const slug of MANAGED_SLUGS) {
    if (!LEGAL_TITLES[slug]) continue;
    const page: Pick<ContentPage, 'kind' | 'title' | 'body' | 'published'> = {
      kind: 'LEGAL',
      title: LEGAL_TITLES[slug]!,
      body: `## Placeholder\n\nThis ${LEGAL_TITLES[slug]!.toLowerCase()} is a **placeholder** and has not been reviewed by a lawyer. Administrators can edit it in the admin portal under Content.`,
      published: true,
    };
    await upsertContent(deps, slug, page, seedAdmin);
  }

  const [c1, c2] = LOCAL_PERSONAS;
  await ensureProfile(deps, { userId: c1.sub, email: c1.email }, { fullName: c1.name, country: 'JP', preferredCurrency: 'JPY', phone: '+81 90 0000 0000' });
  await ensureProfile(deps, { userId: c2.sub, email: c2.email }, { fullName: c2.name, country: 'GB', preferredCurrency: 'GBP' });
  await createAddress(deps, c1.sub, { type: 'SHIPPING', label: 'Home', name: 'Aiko Menon', line1: '1-2-3 Sample-cho', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000', isDefault: true });

  const u1 = (await deps.repos.users.get(c1.sub))!;
  const actor = { type: 'CUSTOMER' as const, id: c1.sub };
  await registerExpectedPackage(deps, c1.sub, { seller: 'Amazon India', orderNumber: '402-0000000-0000000', productDescription: 'Cotton kurta set', packageCount: 1 }, actor);
  const saree = await receivePackage(deps, { lockerId: u1.lockerId, productName: 'Kanjivaram silk saree', seller: 'Sample Silks', weightGrams: 900, dimensions: { lengthCm: 35, widthCm: 28, heightCm: 6 }, condition: 'GOOD', storageLocation: 'A-01-03' }, seedAdmin);
  const books = await receivePackage(deps, { lockerId: u1.lockerId, productName: 'Malayalam novels (3 books)', seller: 'Sample Books', weightGrams: 1400, dimensions: { lengthCm: 25, widthCm: 20, heightCm: 12 }, condition: 'NOT_INSPECTED', storageLocation: 'A-01-04' }, seedAdmin);
  void saree;
  await adminUpdateItem(deps, books.id, { expectedVersion: books.version, restrictionFlags: [], shippingEligibility: 'ALLOWED' }, seedAdmin);

  await createShoppingRequest(deps, c1.sub, {
    items: [{ productName: 'Handloom cotton saree', productUrl: 'https://example.com/saree', quantity: 1, color: 'Mustard', maxBudget: { amount: 800000, currency: 'INR' } }],
    customerNotes: 'I want this saree from this website.',
  }, actor);
}
