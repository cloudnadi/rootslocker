import { expect, test } from '@playwright/test';

/**
 * Admin → Configuration → GST treatment: Services only / Total cost set the "GST on" switches in one step, and a switch
 * changed by hand shows Custom. Nothing is saved, so the other specs keep the default GST settings.
 */
test('the GST treatment sets the GST switches; a hand-picked mix shows Custom', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /Super Admin/ }).click();
  await expect(page.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  await page.goto('/admin/config/');

  const box = page.getByTestId('gst-treatment');
  const treatment = box.getByLabel('Charge GST on');
  const carrier = box.getByLabel(/^Carrier charges/);
  const domestic = box.getByLabel(/^Domestic shipping/);
  const service = box.getByLabel(/^Service charges/);
  const product = box.getByLabel(/^Goods we sell/);

  await expect(treatment).toHaveValue('TOTAL_COST'); // the defaults
  await expect(carrier).toBeChecked();

  await treatment.selectOption('SERVICES_ONLY');
  await expect(service).toBeChecked();
  await expect(carrier).not.toBeChecked();
  await expect(domestic).not.toBeChecked();
  await expect(product).toBeChecked(); // neither treatment changes the goods switch (on by default, tax adviser Dec 2026)
  await expect(box.getByText(/GST on RootsLocker’s own fees only/)).toBeVisible();

  await domestic.check();
  await expect(treatment).toHaveValue('CUSTOM');

  await treatment.selectOption('TOTAL_COST');
  await expect(carrier).toBeChecked();
  await expect(domestic).toBeChecked();
});
