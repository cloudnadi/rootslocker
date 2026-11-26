import { expect, test } from '@playwright/test';

/**
 * BUG-018: the dashboard used to wait for /me, then ask for /me/dashboard, so its main content appeared after two API
 * round trips (2.8 s on a phone). Now both are requested together, and the profile is shown from this tab's last copy.
 */
test('the dashboard asks for its data together with the profile, and reuses the profile within the tab', async ({ page }) => {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Rahul/ }).click();
  await page.waitForURL(/\/account\//);
  await expect(page.getByRole('heading', { name: /Namaste/ })).toBeVisible();

  // Slow /me down: the dashboard request must not wait for it.
  const order: string[] = [];
  await page.route(/\/me$/, async (route) => {
    order.push('me:start');
    await new Promise((r) => setTimeout(r, 1500));
    order.push('me:end');
    await route.continue();
  });
  page.on('request', (r) => { if (r.url().endsWith('/me/dashboard')) order.push('dashboard:start'); });
  await page.goto('/account/');
  await expect(page.getByRole('heading', { name: /Namaste/ })).toBeVisible();
  // With the profile cached in this tab, the dashboard is on screen before the slow /me has answered…
  expect(order).not.toContain('me:end');
  // …and its data was requested without waiting for /me.
  expect(order).toContain('dashboard:start');

  // Sign-out forgets the cached profile.
  await page.unroute(/\/me$/);
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/account'));
  expect(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('rl.cache.')))).toEqual([]);
});
