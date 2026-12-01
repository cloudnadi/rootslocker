import { expect, test } from '@playwright/test';
import { openMenuIfMobile, shot } from './helpers';

/**
 * E. Estimate: calculator, Japan, 5 kg, Medium box → a price or range is shown in JPY and INR →
 * "Request a Confirmed Quote" form is prefilled. (India Post and FedEx are switched on for this run.)
 */
test('E. a visitor estimates 5 kg to Japan in a medium box and carries it into a quote request', async ({ page }, info) => {
  // The visitor has picked yen in the header; the estimate shows the same currency.
  await page.addInitScript(() => window.localStorage.setItem('rl.currency', 'JPY'));
  await page.goto('/');
  await openMenuIfMobile(page);
  await page.getByRole('link', { name: 'Shipping calculator' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Estimate your shipping cost from India.' })).toBeVisible();

  await page.getByLabel('Destination country').selectOption('JP');
  await page.getByLabel('Postal code').fill('150-0001');
  await page.getByText('5 kg', { exact: true }).click();
  await page.getByText('Medium · 35×30×25').click();
  await page.getByLabel('Amount').fill('5000');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(page.getByRole('heading', { name: 'Your estimate' })).toBeFocused();

  // One exact price for the 5.5 kg billed step, in rupees and in yen, as a verified rate
  const express = page.getByTestId('result-EXPRESS');
  await expect(express.getByTestId('estimate-badge')).toHaveText('Based on our current rates');
  await expect(express.getByTestId('range-headline')).toHaveCount(0);
  await expect(express).toContainText('₹12,684');
  await expect(express).toContainText(/≈ ¥[\d,]+ \(approximate\)/);
  await expect(page.getByTestId('rounding-note')).toContainText('billed as 5.5 kg');
  await expect(page.getByTestId('result-ECONOMY').getByTestId('no-rate')).toHaveCount(0); // Economy bills 5.5 kg as 6 kg and has a price (₹3,620)
  await expect(page.getByTestId('result-ECONOMY')).toContainText('₹3,620');

  // "Request a Confirmed Quote": the shipment details come along; only name, email and contents are left
  await express.getByRole('button', { name: 'Request a Confirmed Quote' }).click();
  await expect(page.getByTestId('quote-shipment-summary')).toContainText('5 kg to Japan (150-0001) · 35×30×25 cm · General merchandise · 5000 INR');
  await expect(page.getByTestId('quote-missing')).toHaveCount(0);
  await expect(page.getByLabel('Your name')).toHaveValue('');
  await expect(page.getByLabel('Email address')).toHaveValue('');
  await expect(page.getByLabel('What is in the parcel?')).toHaveValue('');
  await page.getByLabel('Your name').fill('Launch QA');
  await page.getByLabel('Email address').fill('launch.qa@example.com');
  await page.getByLabel('What is in the parcel?').fill('Handloom sarees');
  await page.getByLabel(/I agree to the/).check();
  const [req] = await Promise.all([
    page.waitForRequest((r) => r.url().includes('/public/quote-requests')),
    page.getByRole('button', { name: 'Send quote request' }).click(),
  ]);
  expect(req.postDataJSON()).toMatchObject({ destinationCountry: 'JP', actualWeightKg: 5, dimensionsCm: { lengthCm: 35, widthCm: 30, heightCm: 25 } });
  await expect(page.getByRole('status').filter({ hasText: /your request Q-\w+ has been received/ })).toBeVisible();
  await shot(page, info, 'E-estimate');
});
