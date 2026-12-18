import { expect, test } from '@playwright/test';
import { adminNavLink } from './admin-nav';

/** Customs duty estimates: the admin page edits the per-destination rates the calculator uses. Local seed data only. */

test('an admin changes a destination’s duty rates and the shipping calculator uses them', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Super Admin/ }).click();
  await (await adminNavLink(page, 'Customs duty')).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Customs duty' })).toBeVisible();

  const rules = page.getByTestId('duty-rules');
  await rules.getByRole('button', { name: /^United Kingdom/ }).click();
  const uk = rules.getByRole('listitem').filter({ hasText: 'Remove United Kingdom' });
  // Duty-free limit 0: every UK parcel pays duty. Clothing duty 10%.
  await uk.getByLabel('No duty up to (GBP)').fill('0');
  await uk.getByLabel('Clothing & textiles (sarees, kurtas)').fill('10');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Customs duty settings saved.')).toBeVisible();

  await (await adminNavLink(page, 'Shipping calculator')).click();
  await page.getByLabel('Destination country').selectOption('GB');
  await page.getByLabel('Actual weight (kg)').fill('1');
  await page.getByRole('button', { name: 'Add contents' }).click();
  await page.getByLabel('Category').selectOption('clothing');
  await page.getByLabel('Value (₹)', { exact: true }).fill('5000');
  const duty = page.getByTestId('duty-estimate');
  await expect(duty).toContainText('Customs duty (10%)');
  await expect(duty).toContainText('not charged by RootsLocker');

  // Put the seed values back for other tests.
  await (await adminNavLink(page, 'Customs duty')).click();
  await rules.getByRole('button', { name: /^United Kingdom/ }).click();
  await uk.getByLabel('No duty up to (GBP)').fill('135');
  await uk.getByLabel('Clothing & textiles (sarees, kurtas)').fill('12');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Customs duty settings saved.')).toBeVisible();
});
