import { expect, test } from '@playwright/test';

test('account and admin areas redirect anonymous visitors to login', async ({ page }) => {
  await page.goto('/account/locker/');
  await expect(page).toHaveURL(/\/login\/\?next=/);
  await page.goto('/admin/customers/');
  await expect(page).toHaveURL(/\/admin\/login\//);
});

test('a support agent does not see configuration, catalog or audit navigation', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Support/ }).click();
  const nav = page.getByRole('navigation', { name: 'Admin' }).first();
  await expect(nav.getByRole('link', { name: 'Support' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Configuration' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Products' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Audit Log' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Staff' })).toHaveCount(0);
});
