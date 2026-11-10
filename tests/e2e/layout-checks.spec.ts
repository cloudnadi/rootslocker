import { expect, test, type Page } from '@playwright/test';

/**
 * Pages changed in the latest round: at desktop width and at 390×844 there is no sideways page scroll, any table
 * that scrolls sideways says so (a visible hint), and no "Loading…" screen stays up for more than 2 seconds.
 */
const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
];

const PUBLIC_PAGES = ['/gift-hampers/', '/shipping-calculator/', '/plans-pricing/', '/can-i-ship-this/'];
const ACCOUNT_PAGES = ['/account/gifts/new/', '/account/shopping-list/', '/account/payments/', '/account/quotations/', '/account/shipments/'];

async function signIn(page: Page) {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Aiko/ }).click();
  await page.waitForURL(/\/account\//);
}

async function check(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  // No bare "Loading…" left on screen after 2 seconds (skeleton placeholders are fine).
  await page.waitForTimeout(2000);
  await expect(page.getByText('Loading…', { exact: true }), `${path}: a Loading… screen is still showing after 2 s`).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${path}: the page scrolls sideways`).toBeLessThanOrEqual(0);
  // A table wider than its box scrolls inside it and says so.
  const unhinted = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('table'))
      .filter((t) => (t.parentElement?.scrollWidth ?? 0) > (t.parentElement?.clientWidth ?? 0) + 1)
      .filter((t) => !t.closest('[data-scroll-hint]'))
      .map((t) => t.getAttribute('aria-label') || t.textContent?.slice(0, 30) || 'table'),
  );
  expect(unhinted, `${path}: a table scrolls sideways without a hint`).toEqual([]);
}

for (const size of SIZES) {
  test.describe(`${size.name} ${size.width}×${size.height}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });
    for (const path of PUBLIC_PAGES) test(`public ${path}`, async ({ page }) => check(page, path));
    for (const path of ACCOUNT_PAGES) {
      test(`account ${path}`, async ({ page }) => {
        await signIn(page);
        await check(page, path);
      });
    }
  });
}
