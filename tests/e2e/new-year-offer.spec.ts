import { expect, test } from '@playwright/test';

/**
 * Admin → New Year offer: switch it on, send a test and check who would get the e-mail. Nothing here depends on
 * today's date, and no customer is e-mailed. Local seed data only.
 */
test('an admin switches the New Year offer on, sends a test and checks who would get it', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /Super Admin/ }).click();
  await expect(page.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  await page.goto('/admin/new-year-offer/');
  await expect(page.getByRole('heading', { name: 'New Year offer' })).toBeVisible();

  const settings = page.getByTestId('new-year-settings');
  await settings.getByLabel(/Give the New Year offer/).check();
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect(settings.getByText(/^Saved\./)).toBeVisible();

  await page.getByRole('button', { name: 'Send a test to me' }).click();
  await expect(page.getByText(/^Test sent to /)).toBeVisible();
  await page.getByRole('button', { name: 'Check who would get it' }).click();
  await expect(page.getByText(/not included: they have not switched news and offers on/)).toBeVisible();
  await page.getByLabel(/^Send to everyone/).check();
  await page.getByRole('button', { name: 'Check who would get it' }).click();
  await expect(page.getByText(/included who have not switched news and offers on/)).toBeVisible();

  // Off again, so the specs that run after this one see their usual totals.
  await settings.getByLabel(/Give the New Year offer/).uncheck();
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect.poll(async () => { await page.reload(); return settings.getByLabel(/Give the New Year offer/).isChecked(); }).toBe(false);
});

test('the unsubscribe page refuses a link that is not signed', async ({ page }) => {
  await page.goto('/offers/unsubscribe/?u=someone&t=forged');
  await page.getByRole('button', { name: 'Unsubscribe' }).click();
  await expect(page.getByText(/This link doesn’t look right/)).toBeVisible();
});
