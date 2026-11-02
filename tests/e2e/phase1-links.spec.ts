import { expect, test, type Page } from '@playwright/test';

/** Phase 1: every call-to-action leads somewhere useful, and the Contact page reads ?topic=. */

const card = (page: Page, title: string) => page.locator('#services li').filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });

test.describe('home page service cards and destination tiles', () => {
  test('each service card opens its own page', async ({ page }) => {
    await page.goto('/');
    const expected: [string, string][] = [
      ['Personal Shopping', '/personal-shopper/'],
      ['Parcel Forwarding', '/india-locker/'],
      ['Parcel Consolidation', '/india-locker/#consolidation'],
      ['Local Sourcing & Concierge', '/contact/?topic=sourcing'],
      ['Festival Hampers & Gifting', '/gift-hampers/'],
    ];
    for (const [title, href] of expected) {
      await expect(card(page, title).getByRole('link')).toHaveAttribute('href', href);
    }
  });

  test('consolidation lands on its section; sourcing preselects the topic', async ({ page }) => {
    await page.goto('/');
    await card(page, 'Parcel Consolidation').getByRole('link').click();
    await expect(page).toHaveURL(/\/india-locker\/#consolidation$/);
    await expect(page.locator('#consolidation')).toBeInViewport();
    await expect(page.locator('#consolidation')).toContainText('Combining parcels often lowers the total, but not always. We show you the price before you decide.');
    await page.goto('/');
    await card(page, 'Local Sourcing & Concierge').getByRole('link').click();
    await expect(page).toHaveURL(/\/contact\/\?topic=sourcing$/);
    await expect(page.getByLabel('Topic')).toHaveValue('sourcing');
  });

  test('destination tiles open the calculator with that country preselected', async ({ page }) => {
    const tiles: [string, string][] = [['JP', 'Japan'], ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['AE', 'United Arab Emirates']];
    for (const [code, name] of tiles) {
      await page.goto('/');
      await page.locator('#destinations').getByRole('link', { name: new RegExp(name) }).click();
      await expect(page).toHaveURL(new RegExp(`/shipping-calculator/\\?country=${code}$`));
      await expect(page.getByLabel('Destination country')).toHaveValue(code);
    }
  });

  test('the Europe tile lists the 27 EU countries in the calculator', async ({ page }) => {
    await page.goto('/');
    await page.locator('#destinations').getByRole('link', { name: /Europe/ }).click();
    await expect(page).toHaveURL(/region=eu$/);
    const options = page.getByLabel('Destination country').locator('option');
    await expect(options).toHaveCount(28); // "Choose…" + 27
    await expect(page.getByLabel('Destination country')).toContainText('Germany');
    await expect(page.getByLabel('Destination country')).not.toContainText('Japan');
  });
});

test.describe('Plans & Pricing', () => {
  test('plan cards have a primary CTA', async ({ page }) => {
    await page.goto('/plans-pricing/');
    await expect(page.locator('#forwarding').getByRole('link', { name: 'Get my free India address' })).toHaveAttribute('href', '/register/');
    await expect(page.locator('#personal-shopper').getByRole('link', { name: 'Start a shopping request' })).toHaveAttribute('href', '/personal-shopper/');
    await expect(page.locator('#concierge').getByRole('link', { name: 'Send a sourcing request' })).toHaveAttribute('href', '/contact/?topic=sourcing');
  });

  test('optional services are real links to the Contact page with their topic', async ({ page }) => {
    await page.goto('/plans-pricing/');
    const expected: [RegExp, string][] = [[/packaging|gift/i, 'gift-hampers'], [/storage/i, 'storage'], [/repacking/i, 'repacking'], [/insurance/i, 'insurance'], [/sourcing/i, 'sourcing']];
    const links = page.getByRole('link', { name: /^Request a quote for / });
    const count = await links.count();
    expect(count).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < count; i++) {
      const name = (await links.nth(i).getAttribute('aria-label'))!;
      const topic = expected.find(([re]) => re.test(name))?.[1];
      expect(topic, name).toBeDefined();
      await expect(links.nth(i)).toHaveAttribute('href', `/contact/?topic=${topic}`);
    }
    await links.first().focus();
    await expect(links.first()).toBeFocused();
  });

  test('the closing CTA has no "View Plans & Pricing" link on this page only', async ({ page }) => {
    await page.goto('/plans-pricing/');
    await expect(page.getByRole('link', { name: 'View Plans & Pricing' })).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'View Plans & Pricing' })).toHaveCount(1);
  });
});

test.describe('Contact page', () => {
  test('topic select lists all topics and defaults to General', async ({ page }) => {
    await page.goto('/contact/');
    await expect(page.getByLabel('Topic')).toHaveValue('general');
    await expect(page.getByLabel('Topic').locator('option')).toHaveText(['General', 'Shipping quote', 'Personal shopping', 'Sourcing', 'Gift hampers', 'Storage', 'Insurance', 'Repacking', 'Partnership']);
  });

  test('?topic= prefills the select; unknown topics fall back to General', async ({ page }) => {
    const cases: [string, string][] = [['storage', 'storage'], ['repacking', 'repacking'], ['partnership', 'partnership'], ['bogus', 'general']];
    for (const [topic, value] of cases) {
      await page.goto(`/contact/?topic=${topic}`);
      await expect(page.getByLabel('Topic')).toHaveValue(value);
    }
  });

  test('side panel shows WhatsApp, phone, hours and reply time', async ({ page }) => {
    await page.goto('/contact/');
    const panel = page.getByRole('heading', { name: 'Talk to us' }).locator('..');
    await expect(panel.getByRole('link', { name: /Chat on WhatsApp/ })).toHaveAttribute('href', /^https:\/\/wa\.me\/917306813737/);
    await expect(panel.getByRole('link', { name: '+91 73068 13737', exact: true })).toHaveAttribute('href', 'tel:+917306813737');
    await expect(panel).toContainText('Mon–Sat 9:00–18:00 IST');
    await expect(panel).toContainText('Within 1 business day');
  });

  test('the topic is sent with the message', async ({ page }) => {
    await page.goto('/contact/?topic=insurance');
    await page.getByLabel('Your name').fill('Test Person');
    await page.getByLabel('Email').fill('test@example.com');
    await page.getByLabel('Subject').fill('Insurance question');
    await page.getByLabel('Message').fill('How does insurance work?');
    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes('/public/contact')),
      page.getByRole('button', { name: 'Send message' }).click(),
    ]);
    expect(req.postDataJSON()).toMatchObject({ topic: 'insurance' });
    await expect(page.getByText(/Your reference is/)).toBeVisible();
  });
});

test.describe('footer and shop', () => {
  test('footer has no Shop link, links to Contact us and shows the email as text', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('link', { name: 'Shop', exact: true })).toHaveCount(0);
    await expect(footer.getByRole('link', { name: 'Contact us' })).toHaveAttribute('href', '/contact/');
    await expect(footer).toContainText('support@rootslocker.com');
    await expect(footer.locator('a[href^="mailto:"]')).toHaveCount(0);
  });
});

test.describe('click every CTA', () => {
  const pages = ['/', '/plans-pricing/', '/personal-shopper/', '/india-locker/', '/gift-hampers/'];
  for (const path of pages) {
    test(`links on ${path} and in the footer land on a real page`, async ({ page }, info) => {
      test.setTimeout(240_000);
      await page.goto(path, { waitUntil: 'networkidle' });
      const targets = await page.locator('main a[href], footer a[href]').evaluateAll((els) =>
        els.map((e) => ({ text: (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim(), href: e.getAttribute('href')! })),
      );
      const seen = new Set<string>();
      const rows: string[] = [];
      for (const { text, href } of targets) {
        const key = `${text}|${href}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (/^(mailto:|tel:|https?:)/.test(href)) { rows.push(`${path} | ${text} | ${href} | (external, not clicked)`); continue; }
        await page.goto(path, { waitUntil: 'networkidle' });
        const link = page.locator(`:is(main, footer) a[href="${href}"]`).filter({ hasText: text.slice(0, 20) }).first();
        const target = (await link.count()) ? link : page.locator(`:is(main, footer) a[href="${href}"]`).first();
        await target.scrollIntoViewIfNeeded({ timeout: 5000 });
        const before = page.url();
        await target.click({ timeout: 5000 });
        // Next.js navigates on the client: wait for the URL to settle on the target (or stay, for links to the same page).
        const want = new URL(href, before);
        await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; }, { timeout: 8000 }).toMatch(
          href.startsWith('/account/') ? /^\/login\// : new RegExp(`^${(want.pathname + want.search + want.hash).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
        );
        await page.waitForLoadState('networkidle');
        const u = new URL(page.url());
        const landed = u.pathname + u.search + u.hash;
        const status = await page.locator('h1').first().innerText().catch(() => '(no h1)');
        rows.push(`${path} | ${text} | ${href} | ${landed} | ${status.replace(/\s+/g, ' ')}`);
        expect(status, `${href} should not be a 404`).not.toMatch(/404|not found/i);
      }
      console.log(`LINKS ${info.project.name}\n${rows.join('\n')}`);
    });
  }
});
