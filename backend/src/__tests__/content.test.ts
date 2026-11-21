import { describe, expect, it } from 'vitest';
import { MANAGED_SLUGS, getEditableContent, getPublishedContent, upsertContent } from '../services/content';
import { LEGAL_DEFAULTS } from '../services/legal-defaults';
import { updateConfig } from '../services/config';
import { ADMIN, testDeps } from './helpers';

const LEGAL_SLUGS = MANAGED_SLUGS.filter((s) => s !== 'faq' && s !== 'home-banner');

describe('legal content', () => {
  it('has a built-in draft for every managed legal page', () => {
    for (const slug of LEGAL_SLUGS) expect(LEGAL_DEFAULTS[slug]?.body.length).toBeGreaterThan(500);
  });

  it('serves the built-in draft with fees and business details filled from configuration', async () => {
    const { deps } = testDeps();
    await updateConfig(deps, { expectedVersion: 0, freeStorageDays: 30, storagePolicyConfirmed: true, packagingFeeInr: 25000 }, ADMIN);
    const page = await getPublishedContent(deps, 'locker-terms');
    expect(page.title).toBe('Locker Terms');
    expect(page.body).toContain('**30 days**');
    expect(page.body).toContain('₹250.00');
    const terms = await getPublishedContent(deps, 'terms');
    expect(terms.body).toContain('grievance@rootslocker.com');
    for (const slug of LEGAL_SLUGS) expect((await getPublishedContent(deps, slug)).body).not.toMatch(/\{\{\w+\}\}/);
  });

  it('keeps the item lists on the Prohibited items page, not in the Restricted Products Policy', () => {
    const policy = LEGAL_DEFAULTS['restricted-products']!;
    expect(policy.title).toBe('Restricted Products Policy');
    expect(policy.body).toContain('(/prohibited-items/)');
    // The lists (and their examples) live on /prohibited-items/; the policy holds the terms.
    for (const listed of ['Weapons, firearms', 'Aerosol cans', 'Gold, silver and platinum', 'Incense and agarbatti', 'Power banks']) expect(policy.body).not.toContain(listed);
    for (const heading of ['Prohibited and restricted: the difference', 'How we decide', 'Your responsibilities', 'Country-specific rules', 'What happens to prohibited or counterfeit items']) expect(policy.body).toContain(`## ${heading}`);
    // Other policies that point at "the list" now point at the page that has it.
    expect(LEGAL_DEFAULTS['terms']!.body).toContain('[Prohibited items](/prohibited-items/)');
    expect(LEGAL_DEFAULTS['locker-terms']!.body).toContain('[Prohibited items](/prohibited-items/)');
    expect(LEGAL_DEFAULTS['personal-shopping-terms']!.body).toContain('[Restricted Products Policy](/legal/restricted-products/)');
  });

  it('prefers a published admin version, which may use the same placeholders', async () => {
    const { deps } = testDeps();
    await upsertContent(deps, 'terms', { kind: 'LEGAL', title: 'Our Terms', body: 'Free storage: {{freeStorageDays}} days. {{unknown}}', published: true }, ADMIN);
    const page = await getPublishedContent(deps, 'terms');
    expect(page.title).toBe('Our Terms');
    expect(page.body).toBe('Free storage: 45 days. {{unknown}}');
  });

  it('keeps showing the draft while an admin version is unpublished', async () => {
    const { deps } = testDeps();
    await upsertContent(deps, 'privacy', { kind: 'LEGAL', title: 'Draft', body: 'wip', published: false }, ADMIN);
    expect((await getPublishedContent(deps, 'privacy')).title).toBe('Privacy Policy');
    await expect(getPublishedContent(deps, 'home-banner')).rejects.toThrow();
  });

  it('gives editors the raw template for pages not yet saved', async () => {
    const { deps } = testDeps();
    const draft = await getEditableContent(deps, 'refund-policy');
    expect(draft).toMatchObject({ isDefault: true, published: true, kind: 'LEGAL' });
    expect(draft!.body).toContain('{{supportEmail}}');
    expect(await getEditableContent(deps, 'home-banner')).toBeNull();
  });
});
