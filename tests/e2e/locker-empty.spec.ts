import { expect, test } from '@playwright/test';

/**
 * The locker's empty state. The items list is mocked, so this does not depend on Aiko's seeded items. It lives apart
 * from locker-ship.spec.ts (a serial chain that ships those items) so a failure here cannot make Playwright retry that
 * whole chain against data it has already changed, and so it runs before that chain.
 */
test('empty state: with nothing ready, the locker says so and links to expected packages', async ({ page }) => {
  await page.route('**/me/locker/items', (r) => r.fulfill({ json: { items: [] } }));
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Aiko/ }).click();
  await page.waitForURL(/\/account\//);
  await page.goto('/account/locker/');
  await expect(page.getByTestId('ready-count')).toHaveText('(0)');
  await expect(page.getByText('Nothing ready to ship yet. Parcels appear here once they reach our hub.')).toBeVisible();
  await expect(page.getByTestId('ready-section').getByRole('link', { name: 'Register an expected package' })).toHaveAttribute('href', '/account/packages/new/');
});
