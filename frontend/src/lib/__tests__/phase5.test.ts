import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { messages } from '@/i18n';
import { faqSlug, filterFaq, type FaqItem } from '../faq';
import { LEGAL_SLUGS } from '../legal';
import { emptyPackage, invoiceFileError, packagePayload } from '../packages';
import { passwordChecks, passwordMeetsPolicy, passwordStrength } from '../password';
// @ts-expect-error plain ES module script
import { CONTENT_SLUGS, snapshotContent } from '../../../scripts/snapshot-content.mjs';

describe('FAQ', () => {
  const items = messages<FaqItem[]>('faq.items');
  const groups = messages<{ id: string; title: string }[]>('faq.groups');
  it('has the seven requested groups, in order', () => {
    expect(groups.map((g) => g.title)).toEqual(['Getting started', 'Prices & fees', 'Shipping & delivery', 'Customs & duties', 'Restricted items', 'Gifts', 'Account & support']);
  });
  it('puts every question in a group, and every group has questions', () => {
    for (const i of items) expect(groups.map((g) => g.id), i.q).toContain(i.g);
    for (const g of groups) expect(items.filter((i) => i.g === g.id).length, g.title).toBeGreaterThan(0);
  });
  it('gives every question a unique, URL-safe slug', () => {
    const slugs = items.map((i) => faqSlug(i.q));
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) expect(s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(faqSlug('Can you ship food?')).toBe('can-you-ship-food');
    expect(faqSlug('What if I do not pay the duties, or customs refuses my parcel?')).toMatch(/^what-if-i-do-not-pay-the-duties/);
  });
  it('searches question and answer text, case-insensitively, all words', () => {
    expect(filterFaq(items, '').length).toBe(items.length);
    expect(filterFaq(items, 'STORE').some((i) => i.q === 'How long can you store my items?')).toBe(true);
    const both = filterFaq(items, 'duty free');
    expect(both.every((i) => /duty/i.test(i.q + i.a) && /free/i.test(i.q + i.a))).toBe(true);
    expect(filterFaq(items, 'zzzz-no-such-word')).toEqual([]);
  });
});

describe('invoice file check', () => {
  const MB = 1024 * 1024;
  it('accepts PDF, JPG and PNG up to 10 MB', () => {
    for (const type of ['application/pdf', 'image/jpeg', 'image/png']) expect(invoiceFileError({ type, size: 10 * MB })).toBeUndefined();
  });
  it('rejects other types, empty files and files over 10 MB', () => {
    expect(invoiceFileError({ type: 'image/webp', size: 1000 })).toBe('type');
    expect(invoiceFileError({ type: 'application/zip', size: 1000 })).toBe('type');
    expect(invoiceFileError({ type: 'application/pdf', size: 0 })).toBe('empty');
    expect(invoiceFileError({ type: 'application/pdf', size: 10 * MB + 1 })).toBe('size');
  });
});

describe('package payload', () => {
  it('trims, converts the value to paise and drops blanks', () => {
    const d = { ...emptyPackage(), seller: ' Amazon ', productDescription: ' Kurta ', value: '1250', courier: 'Delhivery', invoice: { key: 'customers/u1/invoices/a.pdf', name: 'a.pdf' }, packageCount: '2' };
    expect(packagePayload(d)).toEqual({ seller: 'Amazon', orderNumber: undefined, trackingNumber: undefined, courier: 'Delhivery', invoiceKey: 'customers/u1/invoices/a.pdf', expectedDeliveryDate: undefined, productDescription: 'Kurta', estimatedValue: { amount: 125000, currency: 'INR' }, packageCount: 2, shipCheck: undefined });
    expect(packagePayload(emptyPackage()).estimatedValue).toBeUndefined();
  });
});

describe('password checklist', () => {
  it('checks each rule', () => {
    expect(passwordChecks('')).toEqual({ length: false, upper: false, lower: false, number: false, symbol: false });
    expect(passwordChecks('abcdefghijkl')).toMatchObject({ length: true, lower: true, upper: false, number: false, symbol: false });
    expect(passwordChecks('Abcdefghij1!')).toEqual({ length: true, upper: true, lower: true, number: true, symbol: true });
  });
  it('rates strength', () => {
    expect(passwordStrength('')).toBe('empty');
    expect(passwordStrength('short1!A')).toBe('weak');
    expect(passwordStrength('Abcdefghij1!')).toBe('good');
    expect(passwordStrength('Abcdefghijklmnop1!')).toBe('strong');
    expect(passwordMeetsPolicy('Abcdefghij1!')).toBe(true);
    expect(passwordMeetsPolicy('abcdefghij1!')).toBe(false);
  });
});

describe('legal page snapshot', () => {
  it('covers exactly the legal pages the site has', () => expect([...CONTENT_SLUGS].sort()).toEqual([...LEGAL_SLUGS].sort()));

  const page = (slug: string) => ({ ok: true, json: async () => ({ slug, title: slug, body: `# ${slug}`, updatedAt: '2026-10-01T00:00:00Z' }) }) as Response;
  const quiet = { warn: () => undefined };

  it('writes one file per page', async () => {
    const root = mkdtempSync(join(tmpdir(), 'snap-'));
    const saved = await snapshotContent({ apiUrl: 'http://api.test/', stage: 'production', root, log: quiet, fetchImpl: async (url: string) => (String(url).endsWith('/public/config') ? ({ ok: true, json: async () => ({ supportedCountries: ['JP', 'DE'] }) } as Response) : page(String(url).split('/').pop()!)) });
    expect(saved).toBe(CONTENT_SLUGS.length);
    expect(readdirSync(join(root, '.content')).length).toBe(CONTENT_SLUGS.length + 1); // + the destination list
    expect(JSON.parse(readFileSync(join(root, '.content', 'destinations.json'), 'utf8'))).toEqual({ supportedCountries: ['JP', 'DE'] });
    expect(JSON.parse(readFileSync(join(root, '.content', 'terms.json'), 'utf8'))).toMatchObject({ slug: 'terms', body: '# terms' });
  });
  it('stops a real deployment when a page cannot be fetched, but lets a local build go on', async () => {
    const down = async () => ({ ok: false, status: 503, json: async () => ({}) }) as Response;
    const root = mkdtempSync(join(tmpdir(), 'snap-'));
    await expect(snapshotContent({ apiUrl: 'http://api.test', stage: 'production', root, log: quiet, fetchImpl: down })).rejects.toThrow(/Could not snapshot/);
    expect(await snapshotContent({ apiUrl: 'http://api.test', stage: 'test', root, log: quiet, fetchImpl: down })).toBe(0);
  });
});
