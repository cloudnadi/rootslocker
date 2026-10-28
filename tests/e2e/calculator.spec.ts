import { expect, test, type Page } from '@playwright/test';

/**
 * Shipping calculator: estimates are honest about their source, economy is never priced
 * without data, handling fees are separate, and quote requests are validated and stored.
 * (E2E runs with STAGE=test, where the unvalidated DHL public benchmark is visible, labelled.)
 */
async function open(page: Page, country = '') {
  await page.goto(`/shipping-calculator/${country ? `?country=${country}` : ''}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Estimate your shipping cost from India.' })).toBeVisible();
  await expect(page).toHaveTitle('International Shipping Fee Calculator | RootsLocker');
}

const express = (page: Page) => page.getByTestId('result-EXPRESS');
const economy = (page: Page) => page.getByTestId('result-ECONOMY');

test('labels a public tariff benchmark, separates the handling fee and updates live', async ({ page }) => {
  await open(page, 'JP');
  await expect(page.getByText('Calculator results are estimates unless explicitly marked as a verified carrier quote.')).toBeVisible();
  await expect(page.getByLabel('Destination country')).toHaveValue('JP');
  await page.getByRole('button', { name: 'Show estimate' }).click();

  await expect(economy(page).getByTestId('estimate-badge')).toHaveText('Quote required');
  await expect(economy(page)).not.toContainText('₹');
  await expect(express(page).getByTestId('estimate-badge')).toHaveText('Public tariff benchmark — not a carrier quote');
  await expect(express(page)).toContainText('Carrier shipping charge₹9,975');
  await expect(express(page)).toContainText('RootsLocker handling fee');
  await expect(express(page)).toContainText('₹997.50');
  await expect(express(page)).toContainText('₹10,972.50');
  await expect(express(page)).toContainText(/not an all-in or confirmed price/);
  await expect(express(page)).toContainText('3–7 business days');
  await expect(express(page)).toContainText('Customs duties, destination taxes and GST');

  // Results follow the inputs without resubmitting.
  await page.getByText('5 kg', { exact: true }).click();
  await expect(express(page)).toContainText('₹15,828');
});

test('a bulky box is priced at its chargeable weight, never at the lighter row', async ({ page }) => {
  await open(page, 'JP');
  await page.getByLabel('Length').fill('40');
  await page.getByLabel('Width').fill('30');
  await page.getByLabel('Height').fill('20');
  await page.getByText('Express', { exact: true }).click();
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(page.getByText('Volumetric weight (÷ 5000)')).toBeVisible();
  await expect(express(page)).toContainText('Chargeable weight used: 5 kg');
  await expect(express(page)).toContainText('₹15,828');
  await expect(economy(page)).toHaveCount(0);
});

test('weights without rate data produce "quote required", not a fabricated price', async ({ page }) => {
  await open(page, 'AE');
  await page.getByText('Other', { exact: true }).click();
  await page.getByLabel('Weight (kg)').fill('3');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(express(page).getByTestId('estimate-badge')).toHaveText('Quote required');
  await expect(express(page)).toContainText('does not cover a chargeable weight of 3 kg');
  await expect(express(page)).not.toContainText('₹');
  await expect(page.getByText('We need a few shipment details to confirm the best available shipping option and final cost.').first()).toBeVisible();
});

test('validates inputs and can be reset', async ({ page }) => {
  await open(page);
  await page.getByLabel('Length').fill('-5');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(page.getByText('Please correct the highlighted fields.')).toBeVisible();
  await expect(page.getByLabel('Destination country')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Length')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Width')).toHaveAttribute('aria-invalid', 'true'); // partial dimensions are not ignored
  await page.getByLabel('Destination country').selectOption('US');
  await page.getByLabel('ZIP code').fill('ABC');
  await expect(page.getByText('Check the format of this postcode.')).toBeVisible();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByLabel('Destination country')).toHaveValue('');
  await expect(page.getByLabel('Length')).toHaveValue('');
});

test('flags contents that need a manual review', async ({ page }) => {
  await open(page, 'AU');
  await page.getByLabel('Parcel contents').selectOption('FOOD_SPECIAL');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(page.getByText('Food and special items need a review of the exact products before we can confirm shipping.')).toBeVisible();
  await expect(page.getByText(/A category does not confirm that an item can be shipped/)).toBeVisible();
});

test('quote request: requires full shipment details and consent, then stores the request', async ({ page }) => {
  await open(page, 'GB');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await express(page).getByRole('button', { name: 'Request a Confirmed Quote' }).click();
  await expect(page.getByRole('heading', { name: 'Request a confirmed quote' })).toBeFocused();
  await expect(page.getByTestId('quote-missing')).toContainText('Origin PIN code, Destination postcode, Parcel dimensions (cm)');

  await page.getByRole('button', { name: 'Send quote request' }).click();
  await expect(page.getByText('This field is required.').first()).toBeVisible();

  await page.getByRole('button', { name: 'Add Origin PIN code' }).click();
  await expect(page.getByLabel(/Origin PIN code/)).toBeFocused(); // jumps straight to the missing field
  await page.getByLabel(/Origin PIN code/).fill('682001');
  await page.getByLabel('Postcode').fill('SW1A 1AA');
  await page.getByText('Medium · 35×30×25').click(); // standard box size fills the dimensions
  await expect(page.getByLabel('Length')).toHaveValue('35');
  await expect(page.getByTestId('quote-missing')).toHaveCount(0);

  await page.getByLabel('Your name').fill('E2E Quote');
  await page.getByLabel('Email address').fill('quote@example.com');
  await page.getByLabel('What is in the parcel?').fill('Two cotton sarees');
  await page.getByRole('button', { name: 'Send quote request' }).click();
  await expect(page.getByText('This field is required.')).toBeVisible(); // consent
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole('button', { name: 'Send quote request' }).click();
  const success = page.getByRole('status').filter({ hasText: /your request Q-\w+ has been received/ });
  await expect(success).toBeVisible();
  await expect(success).toContainText('quote@example.com');
  // The local outbox accepts the acknowledgement, so the site says it was e-mailed.
  await expect(page.getByText(/We have also emailed a confirmation with your reference/)).toBeVisible();
});

test('quote request failures are reported honestly', async ({ page }) => {
  await page.route('**/public/quote-requests', (route) => route.abort('failed'));
  await open(page, 'AE');
  await page.getByLabel(/Origin PIN code/).fill('682001');
  await page.getByLabel('Length').fill('30');
  await page.getByLabel('Width').fill('20');
  await page.getByLabel('Height').fill('15');
  await page.getByLabel('Your name').fill('E2E Quote');
  await page.getByLabel('Email address').fill('quote@example.com');
  await page.getByLabel('What is in the parcel?').fill('Books');
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole('button', { name: 'Send quote request' }).click();
  await expect(page.getByText('We could not send your request just now.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Contact us' }).first()).toBeVisible();
});
