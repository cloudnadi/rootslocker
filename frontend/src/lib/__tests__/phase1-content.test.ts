import { describe, expect, it } from 'vitest';
import { CONTACT_TOPICS, FEATURED_DESTINATIONS, SUPPORTED_DESTINATION_CODES, describeDestinations, fillDestinations, OPTIONAL_SERVICE_KEYS, OPTIONAL_SERVICE_TOPIC, SERVICE_KEYS, isContactTopic } from '@rootslocker/shared';
import { messages, t } from '@/i18n';
import { CALCULATOR_EUROPE_HREF, SERVICE_HREF, calculatorHref, contactHref } from '@/lib/site';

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

describe('result headlines per failing rule type', () => {
  const statuses = ['limited', 'restricted', 'prohibited'] as const;
  const causes = ['export', 'import', 'carrier'] as const;
  it('has its own headline and sentence for every status and cause', () => {
    const seen = new Set<string>();
    for (const s of statuses) {
      for (const c of causes) {
        const h = t(`site.shipCheck.headline.${s}.${c}`, { country: 'Japan' });
        const i = t(`site.shipCheck.headlineIntro.${s}.${c}`, { country: 'Japan' });
        expect(h, `${s}.${c}`).not.toContain('site.shipCheck');
        expect(i, `${s}.${c}`).not.toContain('site.shipCheck');
        seen.add(h);
      }
    }
    expect(seen.size).toBe(9);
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
    const storage = 'Free for 30 days per item, then ₹75 per item per day. We remind you before the free period ends.';
    expect(faq.find((f) => f.q === 'How long can you store my items?')?.a).toBe(storage);
    expect(t('lockerPage.storageText')).toBe(storage);
  });
  it('FAQ consolidation and photo promises', () => {
    expect(faq.find((f) => f.q.startsWith('Can you combine items'))?.a).toContain('Combining parcels often lowers the total, but not always. We show you the price before you decide.');
    expect(messages<string[]>('lockerPage.points')).toContain('We photograph every parcel on arrival.');
  });
});
