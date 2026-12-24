import { describe, expect, it } from 'vitest';
import { CONTACT_TOPICS, DEFAULT_CONFIG, FEATURED_DESTINATIONS, SUPPORTED_DESTINATION_CODES, describeDestinations, fillDestinations, verdictOf, OPTIONAL_SERVICE_KEYS, OPTIONAL_SERVICE_TOPIC, SERVICE_KEYS, STORAGE_POLICY, isContactTopic } from '@rootslocker/shared';
import { en, messages, t } from '@/i18n';
import { FALLBACK_CONFIG } from '@/lib/public-config';
import { CALCULATOR_EUROPE_HREF, SERVICE_HREF, calculatorHref, contactHref } from '@/lib/site';
import { fillConfig, configVars } from '@/lib/config-text';

describe('home page service cards lead somewhere useful', () => {
  it('maps each service to its page', () => {
    expect(SERVICE_HREF).toEqual({
      PERSONAL_SHOPPING: '/personal-shopper/',
      PARCEL_FORWARDING: '/india-locker/',
      CONSOLIDATION: '/india-locker/#consolidation',
      CONCIERGE: '/contact/?topic=sourcing',
      GIFTING: '/gift-hampers/',
    });
    for (const k of SERVICE_KEYS) expect(SERVICE_HREF[k]).toBeDefined();
  });

  it('destination tiles open the calculator with that country preselected', () => {
    expect(FEATURED_DESTINATIONS).toEqual(['JP', 'US', 'GB', 'CA', 'AU', 'AE']); // the six with their own tile and pricing row
    expect(calculatorHref('JP')).toBe('/shipping-calculator/?country=JP');
    expect(CALCULATOR_EUROPE_HREF).toBe('/shipping-calculator/?region=eu');
  });

  it('every "Contact us" link goes to the Contact page', () => {
    expect(contactHref()).toBe('/contact/');
  });
});

describe('contact topics', () => {
  it('offers the agreed topics', () => {
    expect(CONTACT_TOPICS.map((c) => c.label)).toEqual(['General', 'Shipping quote', 'Personal shopping', 'Sourcing', 'Gift hampers', 'Packaging & gift preparation', 'Storage', 'Insurance', 'Repacking', 'Partnership']);
  });
  it('accepts only known ?topic= values (so a prefill can never select a missing option)', () => {
    expect(isContactTopic('sourcing')).toBe(true);
    expect(isContactTopic('nope')).toBe(false);
    expect(isContactTopic(null)).toBe(false);
  });
  it('every optional service links to a real topic', () => {
    for (const k of OPTIONAL_SERVICE_KEYS) expect(isContactTopic(OPTIONAL_SERVICE_TOPIC[k])).toBe(true);
  });
});

describe('result headlines', () => {
  it('has one headline per verdict, in the words the customer expects', () => {
    expect(t('site.shipCheck.verdict.ALLOWED')).toBe('Allowed');
    expect(t('site.shipCheck.verdict.LIMITS')).toBe('Allowed, with limits');
    expect(t('site.shipCheck.verdict.NEEDS_CHECK')).toBe('We need to check this');
    expect(t('site.shipCheck.verdict.CANNOT_SHIP', { country: 'Japan' })).toBe('We can’t ship this to Japan');
  });
  it('every status maps to a verdict headline and badge in the same words', () => {
    for (const s of ['allowed', 'limited', 'needs_review', 'restricted', 'prohibited'] as const) {
      expect(t(`site.shipCheck.verdict.${verdictOf(s)}`, { country: 'Japan' }), s).not.toContain('site.shipCheck');
    }
    expect(t('site.shipCheck.status.needs_review')).toBe(t('site.shipCheck.verdict.NEEDS_CHECK'));
    expect(t('site.shipCheck.status.limited')).toBe(t('site.shipCheck.verdict.LIMITS'));
  });
  it('the sentence under the headline names the rule that decided it, for every status and cause', () => {
    for (const s of ['limited', 'restricted', 'prohibited'] as const) {
      for (const c of ['export', 'import', 'carrier'] as const) expect(t(`site.shipCheck.headlineIntro.${s}.${c}`, { country: 'Japan' }), `${s}.${c}`).not.toContain('site.shipCheck');
    }
  });
  it('a carrier restriction no longer claims a permit or certificate is needed', () => {
    expect(t('site.shipCheck.headlineIntro.restricted.carrier')).not.toMatch(/permit|certificate/i);
    expect(t('site.shipCheck.headlineIntro.restricted.export')).toMatch(/permit or certificate/i);
    expect(t('site.shipCheck.headlineIntro.restricted.import', { country: 'Japan' })).toContain('Japan');
  });
});

describe('launch statements are consistent', () => {
  const dest = `We currently ship to ${describeDestinations(SUPPORTED_DESTINATION_CODES)}. Ask us about other countries.`;
  const faq = messages<{ q: string; a: string }[]>('faq.items');
  it('FAQ destinations answer', () => {
    expect(fillDestinations(faq.find((f) => f.q === 'Which countries do you ship to?')?.a ?? '', SUPPORTED_DESTINATION_CODES)).toBe(dest);
    expect(dest).toContain('Europe (11 countries: Belgium,');
  });
  it('FAQ and locker storage promise', () => {
    const storage = 'Each item is stored free for 45 days from the day we receive it. After that, storage is ₹25 per day for your whole locker, however many items are in it. We email you before the free period ends.';
    expect(faq.find((f) => f.q === 'How long can you store my items?')?.a).toContain('{{storageDays}}');
    expect(fillConfig(faq.find((f) => f.q === 'How long can you store my items?')?.a ?? '')).toBe(storage);
    expect(fillConfig(t('lockerPage.storageText'))).toBe(storage);
    expect(messages<string[]>('lockerPage.points').map((p) => fillConfig(p))).toContain(storage);
    expect(fillConfig(faq.find((f) => f.q === 'What fees will I pay?')?.a ?? '')).toContain('Storage is free for 45 days per item, then ₹25 per day for your whole locker, however many items are in it.');
  });
  it('Plans & Pricing states the storage rule in all three places', () => {
    const summary = 'Free for 45 days per item, then ₹25 per day for your whole locker';
    expect(t('site.plans.forwarding.storage', configVars())).toBe(`${summary}.`);
    expect(t('site.plans.optional.EXTRA_STORAGE.price', configVars())).toBe(summary);
    expect(t('site.plans.fees.storage.amount', configVars())).toBe(summary);
  });
  it('the fees answer and other copy take their numbers from the settings', () => {
    const fees = faq.find((f) => f.q === 'What fees will I pay?')!.a;
    expect(fees).not.toMatch(/₹\d|\d%/);
    for (const text of ['₹249 per outbound shipment', '7.5% for India Post, minimum ₹99', '7% of the product value (minimum ₹199 per request)', '₹250 per shipment', '₹149 per item', 'from ₹199', 'GST at 18%']) expect(fillConfig(fees)).toContain(text);
    const live = { ...FALLBACK_CONFIG, packagingFeeInr: 30000, carriers: FALLBACK_CONFIG.carriers.map((c) => ({ ...c, shippingHandlingFeePct: 9 })) };
    expect(fillConfig(fees, live)).toContain('₹300 per outbound shipment');
    expect(fillConfig(fees, live)).toContain('9% for India Post');
    expect(fillConfig(t('site.shopper.metaDescription'))).toContain('A 7% fee, minimum ₹199.');
  });
  it('page text follows the configured days and rate, and never types them in', () => {
    expect(fillConfig('{{storageDays}} / {{storageFee}} / {{other}}', { ...FALLBACK_CONFIG, freeStorageDays: 60, storageFeePerDayInr: 4000 })).toBe('60 / ₹40 / {{other}}');
    expect(DEFAULT_CONFIG).toMatchObject({ freeStorageDays: 45, storageFeePerDayInr: 2500 });
    expect(FALLBACK_CONFIG).toMatchObject({ freeStorageDays: STORAGE_POLICY.freeDays, storageFeePerDayInr: STORAGE_POLICY.feePerDayInr });
    expect(JSON.stringify(en)).not.toMatch(/₹ ?75 per|(stored|storage is|item is) free for \d+ days|free for 30 days/i);
  });
  it('FAQ consolidation and photo promises', () => {
    expect(faq.find((f) => f.q.startsWith('Can you combine items'))?.a).toContain('Combining parcels often lowers the total, but not always. We show you the price before you decide.');
    expect(messages<string[]>('lockerPage.points')).toContain('We photograph every parcel on arrival.');
  });
});
