import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messages, t } from '@/i18n';

const appDir = join(process.cwd(), 'src', 'app');

/** "/account/help/" → src/app/account/help/page.tsx, trying the (public) and (auth) groups too. */
function routeExists(href: string): boolean {
  const path = href.split('#')[0]!.split('?')[0]!.replace(/^\/|\/$/g, '');
  return ['', '(public)', '(auth)'].some((group) => existsSync(join(appDir, group, path, 'page.tsx')));
}

describe('prohibited items page', () => {
  const never = messages<{ title: string; items: string[] }[]>('prohibited.never');
  const conditions = messages<{ item: string; rule: string }[]>('prohibited.conditions');
  const faq = messages<{ q: string; a: string }[]>('prohibited.faq');

  it('lists the never-shipped groups and the conditional items', () => {
    expect(never.length).toBeGreaterThanOrEqual(6);
    for (const g of never) expect(g.items.length, g.title).toBeGreaterThan(0);
    expect(conditions.length).toBeGreaterThanOrEqual(10);
  });

  it('says power banks and loose batteries cannot be shipped', () => {
    const rule = conditions.find((c) => c.item.startsWith('Electronics'))!.rule;
    expect(rule).toMatch(/power banks and loose batteries are not accepted/i);
    expect(faq.find((f) => /power bank/i.test(f.q))!.a).toMatch(/^No\./);
  });

  it('agrees with the rest of the site on destinations', () => {
    expect(t('prohibited.countryText')).toContain('Japan, the United States, the United Kingdom, Canada, Europe, Australia and the UAE');
  });

  it('every link on the page leads to a real page or an anchor on it', () => {
    for (const s of messages<{ href: string }[]>('prohibited.summary')) expect(s.href).toMatch(/^#/);
    for (const l of messages<{ href: string }[]>('prohibited.links')) expect(routeExists(l.href) || l.href.startsWith('/legal/'), l.href).toBe(true);
    expect(routeExists('/can-i-ship-this/')).toBe(true);
  });
});

describe('account help', () => {
  const groups = messages<{ title: string; items: { q: string; a: string; link?: { href: string } }[] }[]>('help.groups');
  const quick = messages<{ href: string }[]>('help.quick');

  it('every link goes to a page that exists', () => {
    const hrefs = [...quick.map((q) => q.href), ...groups.flatMap((g) => g.items.flatMap((i) => (i.link ? [i.link.href] : [])))];
    expect(hrefs.length).toBeGreaterThan(10);
    for (const h of hrefs) expect(routeExists(h), h).toBe(true);
  });

  it('repeats the agreed storage, photo and consolidation statements', () => {
    const all = groups.flatMap((g) => g.items);
    expect(all.find((i) => i.q.startsWith('How long can you store'))!.a).toBe(t('lockerPage.storageText'));
    expect(all.find((i) => i.q.startsWith('What happens when my parcel arrives'))!.a).toContain('We photograph every parcel on arrival');
    expect(all.find((i) => i.q.startsWith('Will combining'))!.a).toContain('Combining parcels often lowers the total, but not always.');
  });
});

describe('prohibited items page and the Restricted Products Policy do not repeat each other', () => {
  it('the guide holds the lists and points to the policy for the formal terms', () => {
    expect(messages<unknown[]>('prohibited.never').length).toBeGreaterThanOrEqual(6);
    expect(messages<{ href: string }[]>('prohibited.links').some((l) => l.href === '/legal/restricted-products/')).toBe(true);
    expect(t('prohibited.updated')).toContain('Restricted Products Policy');
    // What happens to a prohibited item is spelled out once, in the policy.
    expect(t('prohibited.afterText')).toContain('Restricted Products Policy');
    expect(t('prohibited.afterText')).not.toContain('30 days');
  });
  it('the two pages carry distinct names in navigation', () => {
    expect(t('legal.links.restricted-products')).toBe('Restricted Products Policy');
    expect(t('site.nav.prohibited')).toBe('Prohibited items');
  });
});
