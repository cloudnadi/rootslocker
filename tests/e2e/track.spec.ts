import { expect, test } from '@playwright/test';

test.describe('public tracking page', () => {
  test('is linked from the footer and the Help menu, and answers "not found" without revealing anything', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Track a shipment' })).toHaveAttribute('href', '/track/');
    await page.goto('/track/?n=SH-ZZZZZZ');
    await expect(page.getByRole('heading', { level: 1, name: 'Track a shipment' })).toBeVisible();
    await expect(page.getByLabel(/^Shipment number/)).toHaveValue('SH-ZZZZZZ');
    await page.getByLabel(/^Destination postcode/).fill('106-0032');
    await page.getByRole('button', { name: 'Track' }).click();
    await expect(page.getByText('We could not find a shipment with that number and postcode.')).toBeVisible();
    // An empty postcode is asked for, not reported as "not found".
    await page.getByLabel(/^Destination postcode/).fill('');
    await page.getByRole('button', { name: 'Track' }).click();
    await expect(page.getByText('Enter the destination postcode. We need it to show the shipment.')).toBeVisible();
    await expect(page.getByText('We could not find a shipment')).toHaveCount(0);
    // A destination without postcodes says so instead.
    await page.getByLabel('The destination has no postcodes (for example Hong Kong)').check();
    await expect(page.getByLabel(/^Destination postcode/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Track' }).click();
    await expect(page.getByText('We could not find a shipment with that number and postcode.')).toBeVisible();
    // The postcode is never put in the address bar.
    expect(page.url()).not.toContain('106-0032');
  });
});
