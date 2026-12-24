/**
 * ============================================================================
 *  LOCAL DEVELOPMENT SEED DATA — SAMPLE VALUES, NOT REAL PRICES OR ADDRESSES
 * ============================================================================
 * Populates the in-memory store so every screen can be explored locally.
 * Never imported by Lambda handlers.
 */
import { STORAGE_POLICY, type PlatformConfig, type Product } from '@rootslocker/shared';
import type { AdminActor, Deps } from '../services/context';
import { ensureProfile, createAddress } from '../services/profile';
import { receivePackage, registerExpectedPackage, adminUpdateItem } from '../services/locker';
import { createShoppingRequest } from '../services/shopping';
import { createProduct, upsertCategory } from '../services/catalog';
import { updateConfig } from '../services/config';
import { loadStarterDataset } from '../services/ship-check-admin';
import { createOffer } from '../benefits';

export const LOCAL_PERSONAS = [
  { sub: 'local-customer-1', email: 'aiko.menon@example.com', name: 'Aiko Menon', groups: [], kind: 'customer' },
  { sub: 'local-customer-2', email: 'rahul.nair@example.com', name: 'Rahul Nair', groups: [], kind: 'customer' },
  { sub: 'local-admin-super', email: 'super@rootslocker.local', name: 'Super Admin', groups: ['SUPER_ADMIN'], kind: 'admin' },
  { sub: 'local-admin-ops', email: 'ops@rootslocker.local', name: 'Operations', groups: ['OPERATIONS'], kind: 'admin' },
  { sub: 'local-admin-shopper', email: 'shopper@rootslocker.local', name: 'Shopping Agent', groups: ['SHOPPING_AGENT'], kind: 'admin' },
  { sub: 'local-admin-finance', email: 'finance@rootslocker.local', name: 'Finance', groups: ['FINANCE'], kind: 'admin' },
  { sub: 'local-admin-content', email: 'content@rootslocker.local', name: 'Content Manager', groups: ['CONTENT_MANAGER'], kind: 'admin' },
  { sub: 'local-admin-auditor', email: 'auditor@rootslocker.local', name: 'Auditor', groups: ['AUDITOR'], kind: 'admin' },
  { sub: 'local-admin-support', email: 'support@rootslocker.local', name: 'Support', groups: ['SUPPORT'], kind: 'admin' },
] as const;

const seedAdmin: AdminActor = { type: 'ADMIN', id: 'local-admin-super', email: 'super@rootslocker.local' };

const SAMPLE_CONFIG: Partial<PlatformConfig> = {
  // SAMPLE GST details (a well-formed but made-up GSTIN) so invoices can be tried locally. Never use in production.
  gst: { gstin: '32AAAAA0000A1ZB', stateCode: '32', invoicePrefix: 'RL', defaultRatePct: 18, rateByCode: {}, sacByCode: { DEFAULT: '998599', DOMESTIC_SHIPPING: '996812', INTERNATIONAL_SHIPPING: '996812' }, sacByKind: { GOODS: '21069099' }, exportZeroRated: true, lutNumber: 'SAMPLE-LUT-0000', invoiceNotes: 'SAMPLE invoice from local test data.' },
  freeStorageDays: STORAGE_POLICY.freeDays,
  storageFeePerDayInr: STORAGE_POLICY.feePerDayInr,
  exchangeRates: { JPY: 0.58, USD: 84, GBP: 106, EUR: 91, AUD: 55, CAD: 61, SGD: 62, AED: 22.9 },
  carriers: [
    {
      code: 'DHL', name: 'DHL Express (SAMPLE RATES)', enabled: true, volumetricDivisor: 5000,
      serviceLevels: [{ code: 'EXPRESS', name: 'Express Worldwide' }],
      // Only destinations the DHL public benchmark does not cover: admin rate cards take precedence,
      // so sample rates for JP/US/GB/CA/AU/AE would hide the benchmark the calculator demonstrates.
      rateCard: [
        { zone: 'ASIA', countries: ['SG'], baseInr: 180000, perKgInr: 90000, estimatedDays: { min: 3, max: 5 } },
        { zone: 'EUROPE', countries: ['DE', 'FR', 'NL', 'IE'], baseInr: 250000, perKgInr: 120000, estimatedDays: { min: 4, max: 7 } },
      ],
    },
    // No economy sample rates: the website must never show a fabricated economy price.
    { code: 'INDIA_POST', name: 'India Post', enabled: true, volumetricDivisor: 5000, shippingHandlingFeePct: 6, serviceLevels: [{ code: 'EMS', name: 'EMS Speed Post' }], rateCard: [] },
    { code: 'FEDEX', name: 'FedEx', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'IP', name: 'International Priority' }], rateCard: [] },
    { code: 'UPS', name: 'UPS', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'SAVER', name: 'Worldwide Saver' }], rateCard: [] },
  ],
  countryRestrictions: { AU: ['PERISHABLE', 'FOOD'] },
  business: {
    legalName: 'ROOTSLOCKER (SAMPLE COMPANY)', registeredAddress: 'Sample Building, Sample Road, Kochi, Kerala 682001, India',
    supportEmail: 'support@rootslocker.com', grievanceOfficerName: 'Sample Grievance Officer', grievanceOfficerEmail: 'grievance@rootslocker.com',
    jurisdiction: 'Kochi, Kerala',
  },
  warehouse: {
    id: 'IN-01', name: 'RootsLocker India Hub (SAMPLE)', line1: 'Sample Building, 1st Floor', line2: 'Sample Road',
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

/**
 * Which sample providers are switched on. Only India Post by default (the current launch setup); set
 * SEED_CARRIERS_ON=INDIA_POST,FEDEX (comma-separated codes) to switch others on, as the e2e run does for Express.
 */
const carriersOn = () => new Set((process.env.SEED_CARRIERS_ON ?? 'INDIA_POST').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean));

export async function seedLocalData(deps: Deps) {
  const on = carriersOn();
  const carriers = (SAMPLE_CONFIG.carriers ?? []).map((c) => ({ ...c, enabled: on.has(c.code) }));
  await updateConfig(deps, { expectedVersion: 0, ...SAMPLE_CONFIG, carriers }, seedAdmin);
  // "Can I ship this?" dataset (rootslocker_seed_rules.json) — all rules unverified, as given.
  await loadStarterDataset(deps, seedAdmin);

  for (const [slug, name, kind] of CATEGORIES) await upsertCategory(deps, { slug, name, kind }, seedAdmin);
  for (const p of PRODUCTS) await createProduct(deps, p, seedAdmin);
  // SAMPLE welcome offer (the launch campaign's code): 10% off RootsLocker fees on a first order, up to ₹500, also applied
  // automatically. The real values are set in Admin → Offers.
  await createOffer(deps, { name: 'Welcome offer (SAMPLE)', description: '10% off RootsLocker fees on your first order', code: 'WELCOMEHOME', automatic: true, benefit: { type: 'PERCENT', percent: 10, maxDiscountInr: 50_000 }, firstOrderOnly: true, perCustomerLimit: 1 }, seedAdmin);

  const [c1, c2] = LOCAL_PERSONAS;
  await ensureProfile(deps, { userId: c1.sub, email: c1.email }, { fullName: c1.name, country: 'JP', preferredCurrency: 'JPY', phone: '+81 90 0000 0000' });
  await ensureProfile(deps, { userId: c2.sub, email: c2.email }, { fullName: c2.name, country: 'GB', preferredCurrency: 'GBP' });
  // Every customer has a billing address (the address on invoices); it is required before paying.
  await createAddress(deps, c1.sub, { type: 'BILLING', label: 'Billing', name: c1.name, line1: '1-2-3 Sample-cho', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000', isDefault: true });
  await createAddress(deps, c2.sub, { type: 'BILLING', label: 'Billing', name: c2.name, line1: '10 Sample Street', city: 'London', region: 'England', postalCode: 'SW1A 1AA', country: 'GB', phone: '+44 7700 900000', isDefault: true });
  await createAddress(deps, c2.sub, { type: 'SHIPPING', label: 'Home', name: c2.name, line1: '22 Sample Lane', city: 'London', region: 'England', postalCode: 'E1 6AN', country: 'GB', phone: '+44 7700 900001', isDefault: true });
  await createAddress(deps, c1.sub, { type: 'SHIPPING', label: 'Home', name: 'Aiko Menon', line1: '1-2-3 Sample-cho', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000', isDefault: true });

  const u1 = (await deps.repos.users.get(c1.sub))!;
  const actor = { type: 'CUSTOMER' as const, id: c1.sub };
  await registerExpectedPackage(deps, c1.sub, { seller: 'Amazon India', orderNumber: '402-0000000-0000000', productDescription: 'Cotton kurta set', packageCount: 1 }, actor);
  const saree = await receivePackage(deps, { lockerId: u1.lockerId, noPhotosReason: 'Sample data', productName: 'Kanjivaram silk saree', seller: 'Sample Silks', weightGrams: 900, dimensions: { lengthCm: 35, widthCm: 28, heightCm: 6 }, condition: 'GOOD', storageLocation: 'A-01-03' }, seedAdmin);
  const books = await receivePackage(deps, { lockerId: u1.lockerId, noPhotosReason: 'Sample data', productName: 'Malayalam novels (3 books)', seller: 'Sample Books', weightGrams: 1400, dimensions: { lengthCm: 25, widthCm: 20, heightCm: 12 }, condition: 'NOT_INSPECTED', storageLocation: 'A-01-04' }, seedAdmin);
  void saree;
  // Two more parcels in the locker, so Aiko has three items "ready to ship" (the saree and these) and one still
  // being checked in (the books): enough to try selecting several and requesting a shipping quote.
  for (const [name, seller, grams, dims, where] of [
    ['Brass pooja lamp', 'Sample Handicrafts', 1200, { lengthCm: 24, widthCm: 24, heightCm: 20 }, 'A-01-05'],
    ['Handloom cotton towels (set of 4)', 'Sample Weavers', 700, { lengthCm: 30, widthCm: 22, heightCm: 12 }, 'A-01-06'],
  ] as const) {
    const it = await receivePackage(deps, { lockerId: u1.lockerId, noPhotosReason: 'Sample data', productName: name, seller, weightGrams: grams, dimensions: dims, condition: 'GOOD', storageLocation: where }, seedAdmin);
    await adminUpdateItem(deps, it.id, { expectedVersion: it.version, restrictionFlags: [], shippingEligibility: 'ALLOWED' }, seedAdmin);
  }
  await adminUpdateItem(deps, books.id, { expectedVersion: books.version, restrictionFlags: [], shippingEligibility: 'ALLOWED' }, seedAdmin);

  await createShoppingRequest(deps, c1.sub, {
    items: [{ productName: 'Handloom cotton saree', productUrl: 'https://example.com/saree', quantity: 1, color: 'Mustard', maxBudget: { amount: 800000, currency: 'INR' } }],
    customerNotes: 'I want this saree from this website.',
  }, actor);
}
