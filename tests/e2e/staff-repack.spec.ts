import { expect, test } from '@playwright/test';

/**
 * Runs after locker-ship.spec.ts, which requests a shipment with "Remove seller boxes" and "Gift preparation":
 * staff see the choices and the quotation builder is pre-filled with them.
 */
test('staff see the repacking the customer chose and the quotation lines follow it', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Super Admin/ }).click();
  await page.getByRole('navigation', { name: 'Admin' }).first().getByRole('link', { name: 'Shipments' }).click();
  await page.getByRole('link', { name: /^SH-/ }).first().click();
  await expect(page.getByText('Remove seller boxes · Gift preparation')).toBeVisible();
  await expect(page.getByText(/customer was shown ₹449\.00/)).toBeVisible();

  await page.getByLabel('Move to').selectOption('PREPARING');
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(page.getByText('Create quotation')).toBeVisible();
  await expect(page.getByLabel('Repacking: remove seller boxes')).toBeChecked();
  await expect(page.getByLabel(/Repacking: gift preparation/)).toBeChecked();
  await expect(page.getByLabel(/Items with extra protection/)).toHaveValue('0');
  // The preview uses the pricing configuration
  await expect(page.getByText('Gift preparation', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Repacking', { exact: true }).first()).toBeVisible();

  await page.getByLabel(/Items with extra protection/).fill('2');
  await expect(page.getByText(/Extra protection for fragile items \(2 × 149\)/)).toBeVisible();
  await page.getByLabel(/Repacking: gift preparation/).uncheck();
  await expect(page.getByText('Gift preparation', { exact: true })).toHaveCount(0);
});
