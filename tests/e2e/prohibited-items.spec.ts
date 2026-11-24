import { expect, test } from '@playwright/test';

test.describe('prohibited items page', () => {
  test('is linked from the footer and from the checker', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Prohibited items' }).click();
    await expect(page).toHaveURL(/\/prohibited-items\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'What you can’t ship from India' })).toBeVisible();
    await page.goto('/can-i-ship-this/');
    await page.getByRole('link', { name: 'See the full list of prohibited and restricted items' }).click();
    await expect(page).toHaveURL(/\/prohibited-items\/$/);
  });

  test('shows the never-shipped groups, the conditions table and the FAQ', async ({ page }) => {
    await page.goto('/prohibited-items/');
    await expect(page.getByRole('heading', { name: 'Items we never ship' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: 'Dangerous goods' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Items that ship only with conditions' });
    await expect(table.getByRole('row', { name: /Electronics and mobile phones/ })).toContainText('Power banks and loose batteries are not accepted');
    await page.getByText('Can I ship a power bank or a loose battery?').click();
    await expect(page.getByText(/Carriers do not accept power banks/)).toBeVisible();
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(ld.join('')).toContain('FAQPage');
  });

  test('the summary cards jump to their sections and the checker CTA opens the checker', async ({ page }) => {
    await page.goto('/prohibited-items/');
    await page.getByRole('link', { name: /Never shipped/ }).first().click();
    await expect(page).toHaveURL(/#never-shipped$/);
    await expect(page.locator('#never-shipped')).toBeInViewport();
    await page.getByTestId('prohibited-check').getByRole('link', { name: 'Check an item' }).click();
    await expect(page).toHaveURL(/\/can-i-ship-this\/$/);
  });

  test('is in the sitemap', async ({ request }) => {
    const res = await request.get('/sitemap.xml');
    expect(await res.text()).toContain('/prohibited-items/');
  });
});

test.describe('account help', () => {
  test('is in the account navigation and its links work', async ({ page }) => {
    await page.goto('/dev-login/?realm=customer');
    await page.getByRole('button', { name: /Rahul Nair/ }).click();
    await expect(page.getByRole('heading', { name: /Namaste/ })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Help', exact: true })).toBeVisible();
    await page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Help', exact: true }).click();
    await expect(page).toHaveURL(/\/account\/help\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Help' })).toBeVisible();

    await page.getByRole('link', { name: /Read the list/ }).click();
    await expect(page).toHaveURL(/\/prohibited-items\/$/);

    await page.goto('/account/help/');
    await page.getByText('How long can you store my items?').click();
    await expect(page.getByText('After that, storage is ₹75 per day for your whole locker')).toBeVisible();
    await page.getByText('How do I tell you a package is coming?').click();
    await page.getByRole('link', { name: /Register an expected package/ }).click();
    await expect(page).toHaveURL(/\/account\/packages\/new\/$/);
    await expect(page.getByRole('link', { name: 'See what can’t be shipped' })).toHaveAttribute('href', '/prohibited-items/');
  });

  test('anonymous visitors are sent to sign in', async ({ page }) => {
    await page.goto('/account/help/');
    await expect(page).toHaveURL(/\/login\//);
  });
});

test.describe('prohibited items guide vs Restricted Products Policy', () => {
  test('the policy holds the terms and points to the guide; the guide points back', async ({ page }) => {
    await page.goto('/legal/restricted-products/');
    await expect(page.getByRole('heading', { level: 1, name: 'Restricted Products Policy' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'How we decide' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your responsibilities' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Never shipped' })).toHaveCount(0); // the lists are on the guide
    await page.getByRole('main').getByRole('link', { name: 'Prohibited items' }).first().click();
    await expect(page).toHaveURL(/\/prohibited-items\/$/);
    await expect(page.getByRole('heading', { name: 'Items we never ship' })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: /Restricted Products Policy/ }).first().click();
    await expect(page).toHaveURL(/\/legal\/restricted-products\/$/);
  });

  test('the footer names them differently', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('link', { name: 'Prohibited items' })).toHaveAttribute('href', '/prohibited-items/');
    await expect(footer.getByRole('link', { name: 'Restricted Products Policy' })).toHaveAttribute('href', '/legal/restricted-products/');
  });
});
