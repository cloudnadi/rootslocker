import { expect, test } from '@playwright/test';

/**
 * Every exported page carries its own script-hash Content-Security-Policy (frontend/scripts/add-csp-hashes.mjs), so an inline script
 * that is not one of the page's own is blocked. These tests keep that true: the policy exists, never allows 'unsafe-inline', blocks
 * an injected script, and does not block the app's own scripts.
 */
const pages = ['/', '/contact/', '/shipping-calculator/', '/login/', '/account/'];

for (const path of pages) {
  test(`${path} carries a script-hash policy without unsafe-inline`, async ({ page }) => {
    await page.goto(path);
    const policies = await page
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('content') ?? ''));
    expect(policies).toHaveLength(1);
    expect(policies[0]).toMatch(/^script-src 'self' 'sha256-/);
    expect(policies[0]).not.toContain('unsafe-inline');
    expect(policies[0]).not.toContain('unsafe-eval');
  });
}

test('the page policy blocks an injected inline script and not the app', async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __csp: string[] }).__csp ??= [];
      (window as unknown as { __csp: string[] }).__csp.push(
        `${e.violatedDirective}: ${e.sample ?? ''}`,
      );
    });
  });
  await page.goto('/contact/');
  await expect(page.getByRole('contentinfo')).toBeVisible(); // the app hydrated and rendered
  const before = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
  expect(before, 'the page itself must not violate its own policy').toEqual([]);

  // Simulate an XSS payload: an inline script added to the page.
  const ran = await page.evaluate(() => {
    const s = document.createElement('script');
    s.textContent = 'window.__injected = 1';
    document.head.appendChild(s);
    return (window as unknown as { __injected?: number }).__injected ?? 0;
  });
  expect(ran, "an inline script that is not one of the page's own must not run").toBe(0);
  const after = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
  expect(after.length).toBeGreaterThan(0);
  expect(after[0]).toContain('script-src');
});
