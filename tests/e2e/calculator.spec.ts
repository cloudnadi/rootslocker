import { expect, test, type Page } from '@playwright/test';

/**
 * Shipping calculator: estimates are honest about their source, economy is never priced
 * without data, handling fees are separate, and quote requests are validated and stored.
 * (E2E runs with India Post and FedEx switched on; DHL and UPS are off.)
 */
async function open(page: Page, country = '') {
  await page.goto(`/shipping-calculator/${country ? `?country=${country}` : ''}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Estimate your shipping cost from India.' })).toBeVisible();
  await expect(page).toHaveTitle('International Shipping Fee Calculator | RootsLocker');
}

/** The calculator shows the second currency picked in the header; pick yen before the page loads. */
async function useYen(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('rl.currency', 'JPY'));
}

/** Postcode, service choice, contents and declared value sit under "More options" (closed by default). */
async function moreOptions(page: Page) {
  const details = page.getByTestId('more-options');
  if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await details.locator('summary').click();
}
const express = (page: Page) => page.getByTestId('result-EXPRESS');
const economy = (page: Page) => page.getByTestId('result-ECONOMY');

test('shows verified rates with one shipping charge and updates live', async ({ page }) => {
  await useYen(page);
  await open(page, 'JP');
  await expect(page.getByText('Calculator results are estimates unless explicitly marked as a verified carrier quote.')).toBeVisible();
  await expect(page.getByLabel('Destination country')).toHaveValue('JP');
  await page.getByRole('button', { name: 'Show estimate' }).click();

  // The calculator opens at 5 kg (the 2 kg preset was removed). Economy: the RootsLocker Economy card (India Post tariff incl. GST), a verified rate.
  await expect(economy(page).getByTestId('estimate-badge')).toHaveText('Based on our current rates');
  await expect(economy(page)).toContainText('RootsLocker Economy');
  // One shipping charge: carrier ₹3,198 + India Post handling 12.5% (₹400). The carrier rate is never shown apart.
  await expect(economy(page)).toContainText('Shipping charge');
  await expect(economy(page)).toContainText('₹3,598');
  await expect(economy(page)).not.toContainText('₹3,198');
  await expect(economy(page)).toContainText('5–10 business days');
  // Express: the contracted FedEx rate (Japan is zone H) comes first.
  await expect(express(page).getByTestId('estimate-badge')).toHaveText('Based on our current rates');
  await expect(express(page)).toContainText('FedEx · International Priority');
  // Carrier ₹8,653 + handling ₹865 (₹865.30 rounded) = one shipping charge of ₹9,518.
  await expect(express(page)).toContainText('₹9,518');
  await expect(express(page)).not.toContainText('₹8,653');
  await expect(express(page)).not.toContainText('Carrier shipping charge');
  await expect(express(page)).not.toContainText('this is not a confirmed price'); // a contracted rate is not marked illustrative
  await expect(express(page)).toContainText('3–7 business days');
  await expect(express(page)).toContainText('Customs duties and destination taxes');
  // Customers see the carrier and service, never the internal source of the rate card.
  await expect(express(page)).toContainText('Based on FedEx International Priority rates, checked');
  for (const internal of ['special account rates', 'supplied by the owner', 'FGN_AIR_PARCEL']) await expect(page.locator('main')).not.toContainText(internal);
  // Fuel surcharge: no current percentage is on file (0%), so the line is hidden rather than shown as "0%".
  await expect(express(page)).not.toContainText('Fuel surcharge (');
  await expect(express(page).getByTestId('fuel-note')).toBeVisible();
  // The same total in the currency picked in the header (yen here), labelled approximate.
  await expect(express(page)).toContainText(/≈ ¥[\d,]+ \(approximate\)/);

  // Results follow the inputs without resubmitting.
  await page.getByText('10 kg', { exact: true }).click();
  await expect(express(page)).toContainText('₹16,786'); // carrier ₹15,260 + handling ₹1,526
});

test('the second currency follows the header, not the destination', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('rl.currency', 'GBP'));
  await open(page, 'JP');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(express(page)).toContainText(/≈ £[\d,.]+ \(approximate\)/);
  await expect(express(page)).not.toContainText('¥');
});

test('a weight beyond the Economy card keeps "Quote required" with one clear message', async ({ page }) => {
  // The Economy card (India Post) covers 1 to 20 kg, so a 25 kg parcel (typed under "Other") has no Economy rate.
  await page.goto('/shipping-calculator/?country=GB&weight=25');
  await expect(page.getByLabel('Weight (kg)')).toHaveValue('25');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(economy(page).getByTestId('estimate-badge')).toHaveText('Quote required');
  await expect(economy(page)).not.toContainText('₹');
  await expect(economy(page).getByTestId('no-rate')).toContainText('We don’t have a published rate for this yet. Send the form below and we’ll reply with a confirmed price within 1 business day.');
});

test('a quote link from the pricing table opens the quote form with destination, weight and service filled in', async ({ page }) => {
  await page.goto('/shipping-calculator/?country=GB&weight=5&service=ECONOMY#quote');
  await expect(page.getByRole('heading', { name: 'Request a confirmed quote' })).toBeInViewport();
  await expect(page.getByLabel('Destination country')).toHaveValue('GB');
  await expect(page.getByText('5 kg', { exact: true })).toBeVisible();
  await expect(page.getByLabel(/Anything else we should know/)).toHaveValue('Please send me a confirmed price for economy shipping.');
});

test('a bulky box is priced at its chargeable weight, never at the lighter row', async ({ page }) => {
  await page.goto('/shipping-calculator/?country=JP&weight=2'); // a light 2 kg parcel (typed under "Other") in a bigger box
  await page.getByLabel('Length').fill('40');
  await page.getByLabel('Width').fill('30');
  await page.getByLabel('Height').fill('20');
  await moreOptions(page);
  await page.getByText('Express', { exact: true }).click();
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(page.getByTestId('rounding-note')).toHaveText('Volumetric 4.8 kg → billed as 5 kg (this carrier bills in 0.5 kg steps).');
  await expect(express(page)).toContainText('Chargeable weight used: 5 kg');
  await expect(express(page)).toContainText('₹9,518'); // FedEx Japan 5 kg (+ handling), not the 4.8 kg or lighter row
  await expect(economy(page)).toHaveCount(0);
});

test('every 0.5 kg step has one exact price, never a range', async ({ page }) => {
  await open(page, 'AE');
  await page.getByText('Other', { exact: true }).click();
  await page.getByLabel('Weight (kg)').fill('3');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(express(page).getByTestId('estimate-badge')).toHaveText('Based on our current rates');
  await expect(express(page).getByTestId('range-headline')).toHaveCount(0);
  await expect(express(page)).not.toContainText('This range runs from');
});

test('a typed weight goes in 0.5 kg steps, and the billing note agrees with every card (BUG-015)', async ({ page }) => {
  await open(page, 'US');
  await page.getByText('Other', { exact: true }).click();
  const weight = page.getByLabel('Weight (kg)');
  await expect(weight).toHaveAttribute('min', '0.5');
  await expect(weight).toHaveAttribute('step', '0.5');
  for (const kg of ['0.05', '0.1', '1.2']) {
    await weight.fill(kg);
    await page.getByRole('button', { name: 'Show estimate' }).click();
    await expect(page.getByText('Enter the weight in 0.5 kg steps, for example 0.5, 1 or 2.5 kg.')).toBeVisible();
    await expect(page.getByTestId('result-EXPRESS')).toHaveCount(0);
  }
  await weight.fill('0.5');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(page.getByText('Enter the weight in 0.5 kg steps, for example 0.5, 1 or 2.5 kg.')).toHaveCount(0);
  await expect(express(page)).toContainText('Chargeable weight used: 0.5 kg');
  // Economy (whole kilos, quote required at this weight) shows 1 kg, so the note must not claim a single billed weight.
  await expect(page.getByTestId('rounding-note')).toHaveText('Actual weight 0.5 kg is used. Each service rounds up in its own steps; the billed weight is shown on each result.');
});

test('a weight beyond every published rate asks for a quote and fills in the quote form', async ({ page }) => {
  await open(page, 'AE');
  await page.getByText('Other', { exact: true }).click();
  await page.getByLabel('Weight (kg)').fill('31');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(express(page).getByTestId('estimate-badge')).toHaveText('Quote required');
  await expect(express(page).getByTestId('no-rate')).toContainText('We don’t have a published rate for this yet.');
  await expect(express(page)).not.toContainText('₹');
  await express(page).getByRole('button', { name: 'Send the form below' }).click();
  await expect(page.getByRole('heading', { name: 'Request a confirmed quote' })).toBeFocused();
  await expect(page.getByLabel(/Anything else we should know/)).toHaveValue('Please send me a confirmed price for express shipping.');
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
  await moreOptions(page);
  await page.getByLabel('Postal code').fill('ABC');
  await expect(page.getByText('Check the format of this postal code.')).toBeVisible();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByLabel('Destination country')).toHaveValue('');
  await expect(page.getByLabel('Length')).toHaveValue('');
});

test('flags contents that need a manual review', async ({ page }) => {
  await open(page, 'AU');
  await moreOptions(page);
  await page.getByLabel('Parcel contents').selectOption('FOOD_SPECIAL');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(page.getByText('Food and special items need a review of the exact products before we can confirm shipping.')).toBeVisible();
  await expect(page.getByText(/A category does not confirm that an item can be shipped/)).toBeVisible();
});

test('quote request: needs the parcel size and consent but not a postal code, and never fails silently (BUG-013)', async ({ page }) => {
  await open(page, 'GB');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await express(page).getByRole('button', { name: 'Request a Confirmed Quote' }).click();
  await expect(page.getByRole('heading', { name: 'Request a confirmed quote' })).toBeFocused();
  await expect(page.getByTestId('quote-missing')).toHaveText('For a confirmed quote, please add these shipment details: Parcel dimensions (cm).');

  await page.getByRole('button', { name: 'Send quote request' }).click();
  await expect(page.getByText('This field is required.').first()).toBeVisible();

  // Every contact field filled, the parcel size still missing: the visitor is told, not left with a button that does nothing.
  await page.getByLabel('Your name').fill('E2E Quote');
  await page.getByLabel('Email address').fill('quote@example.com');
  await page.getByLabel('What is in the parcel?').fill('Two cotton sarees');
  await page.getByLabel(/I agree to the/).check();
  let posted = 0;
  page.on('request', (r) => { if (r.url().includes('/public/quote-requests')) posted++; });
  await page.getByRole('button', { name: 'Send quote request' }).click();
  await expect(page.getByTestId('quote-missing-submit')).toHaveText('Your request was not sent yet. Add the details above, then send it again.');
  await expect(page.getByTestId('quote-missing-box')).toBeFocused();
  await expect(page.getByRole('alert').filter({ has: page.getByTestId('quote-missing') })).toBeVisible(); // announced
  expect(posted).toBe(0);

  await page.getByRole('button', { name: 'Add Parcel dimensions (cm)' }).click();
  await page.getByText('Medium · 35×30×25').click(); // standard box size fills the dimensions
  await expect(page.getByLabel('Length')).toHaveValue('35');
  await expect(page.getByTestId('quote-missing')).toHaveCount(0);
  // Everything from the calculator is carried over; no postal code was given and none is asked for.
  await expect(page.getByTestId('quote-shipment-summary')).toContainText('5 kg to United Kingdom · 35×30×25 cm · General merchandise');

  const [req] = await Promise.all([
    page.waitForRequest((r) => r.url().includes('/public/quote-requests')),
    page.getByRole('button', { name: 'Send quote request' }).click(),
  ]);
  expect(req.postDataJSON().destinationPostcode).toBeUndefined();
  const success = page.getByRole('status').filter({ hasText: /your request Q-\w+ has been received/ });
  await expect(success).toBeVisible();
  await expect(success).toContainText('quote@example.com');
  // The local outbox accepts the acknowledgement, so the site says it was e-mailed.
  await expect(page.getByText(/We have also emailed a confirmation with your reference/)).toBeVisible();
});

test('quote request: consent is still required', async ({ page }) => {
  await open(page, 'GB');
  await page.getByText('Medium · 35×30×25').click();
  await page.getByLabel('Your name').fill('E2E Quote');
  await page.getByLabel('Email address').fill('quote@example.com');
  await page.getByLabel('What is in the parcel?').fill('Two cotton sarees');
  await page.getByRole('button', { name: 'Send quote request' }).click();
  await expect(page.getByText('This field is required.')).toBeVisible();
  await expect(page.getByTestId('quote-missing-submit')).toHaveCount(0);
});

test('quote request failures are reported honestly', async ({ page }) => {
  await page.route('**/public/quote-requests', (route) => route.abort('failed'));
  await open(page, 'AE');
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

test('Japan, 5 kg, Medium box: explains the rounding, shows one exact price and a clear no-rate message', async ({ page, isMobile }) => {
  await useYen(page);
  await open(page, 'JP');
  // Origin is plain text, not a form field.
  await expect(page.getByTestId('origin')).toContainText('India, Kerala');
  await expect(page.getByLabel(/Origin/)).toHaveCount(0);

  await page.getByText('5 kg', { exact: true }).click();
  await page.getByText('Medium · 35×30×25').click();
  await page.getByRole('button', { name: 'Show estimate' }).click();

  // Focus moves to the results heading.
  await expect(page.getByRole('heading', { name: 'Your estimate' })).toBeFocused();
  // Express bills in 0.5 kg steps and Economy in whole kilos, so the note compares the weights and each result shows its own billed weight.
  await expect(page.getByTestId('rounding-note')).toContainText('Volumetric weight 5.25 kg is more than the actual 5 kg');
  await expect(express(page)).toContainText('Chargeable weight used: 5.5 kg');
  await expect(economy(page)).toContainText('Chargeable weight used: 6 kg');

  // Express: 5.5 kg has its own FedEx row, so there is one price (carrier ₹11,531 + handling ₹1,153), never a range.
  await expect(express(page).getByTestId('estimate-badge')).toHaveText('Based on our current rates');
  await expect(express(page)).toContainText('₹12,684');
  await expect(express(page).getByTestId('range-headline')).toHaveCount(0);
  await expect(express(page)).not.toContainText('Fuel surcharge (');
  await expect(express(page)).toContainText(/≈ ¥[\d,]+ \(approximate\)/);
  // Economy: the RootsLocker Economy card, 6 kg (5.25 kg rounded up to a whole kilo).
  await expect(economy(page).getByTestId('estimate-badge')).toHaveText('Based on our current rates');
  await expect(economy(page)).toContainText('RootsLocker Economy');
  await expect(economy(page)).toContainText('₹4,102'); // carrier ₹3,646 + India Post handling 12.5% (₹456)
  await expect(economy(page)).not.toContainText(/this is not a confirmed price/); // a verified rate is not marked illustrative
  await expect(page.getByText('will not guess')).toHaveCount(0);

  // The phone-width summary bar exists on phones only.
  const bar = page.getByTestId('sticky-summary');
  if (isMobile) {
    await expect(bar).toBeVisible();
    await expect(bar).toContainText(/5 kg to Japan · from ¥[\d,]+/);
    await expect(bar.getByRole('button', { name: 'View' })).toBeVisible();
  } else {
    await expect(bar).toBeHidden();
  }
});

test('Request a Confirmed Quote carries the shipment over: only name, email and contents are left to add', async ({ page }) => {
  await open(page, 'JP');
  await moreOptions(page);
  await page.getByLabel('Postal code').fill('150-0001');
  await page.getByText('5 kg', { exact: true }).click();
  await page.getByText('Medium · 35×30×25').click();
  await page.getByLabel('Amount').fill('5000');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await express(page).getByRole('button', { name: 'Request a Confirmed Quote' }).click();
  await expect(page.getByTestId('quote-missing')).toHaveCount(0);
  await expect(page.getByTestId('quote-shipment-summary')).toContainText('5 kg to Japan (150-0001) · 35×30×25 cm · General merchandise · 5000 INR');

  await page.getByLabel('Your name').fill('E2E Handoff');
  await page.getByLabel('Email address').fill('handoff@example.com');
  await page.getByLabel('What is in the parcel?').fill('Handloom sarees');
  await page.getByLabel(/I agree to the/).check();
  const [req] = await Promise.all([
    page.waitForRequest((r) => r.url().includes('/public/quote-requests')),
    page.getByRole('button', { name: 'Send quote request' }).click(),
  ]);
  expect(req.postDataJSON()).toMatchObject({ destinationCountry: 'JP', destinationPostcode: '150-0001', actualWeightKg: 5, dimensionsCm: { lengthCm: 35, widthCm: 30, heightCm: 25 }, contents: 'GENERAL', shipmentValue: { amount: 5000, currency: 'INR' } });
  expect(req.postDataJSON().originPin).toBeUndefined();
  await expect(page.getByRole('status').filter({ hasText: /your request Q-\w+ has been received/ })).toBeVisible();
});

test('?country= preselects the destination for every launch country', async ({ page }) => {
  for (const code of ['JP', 'US', 'GB', 'CA', 'AU', 'AE']) {
    await open(page, code);
    await expect(page.getByLabel('Destination country')).toHaveValue(code);
  }
});

test('shows the volumetric formula and an all-in total for the way the customer buys', async ({ page }) => {
  await open(page, 'JP');
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(page.getByTestId('volumetric-formula')).toHaveText('Volumetric weight = L × W × H (cm) ÷ 5,000');

  // Default: ship my own purchases → forwarding fee per shipment on top of the shipping-only total (Japan, 5 kg).
  const allIn = express(page).getByTestId('all-in');
  await expect(allIn).toContainText('₹9,518');
  await expect(allIn).toContainText('Forwarding & consolidation fee₹499');
  // A customer outside India (the default): our fees and the shipping charge are exports, so no GST: ₹9,518 + ₹499.
  await expect(allIn).toContainText('None: our fees and the shipping charge are exports');
  await expect(allIn).toContainText('₹10,017');
  await expect(allIn).not.toContainText('GST (18%)');

  // Personal Shopper: 7% of the product value (minimum ₹299), so a product value is needed; the forwarding fee is added too.
  await moreOptions(page);
  await page.getByTestId('service-mode').getByText('Personal Shopper', { exact: true }).click();
  await expect(express(page).getByTestId('all-in-needs-value')).toBeVisible();
  await expect(express(page).getByText('Estimated all-in total')).toHaveCount(0);
  await page.getByLabel(/^Product value/).fill('2000');
  await expect(express(page).getByTestId('all-in')).toContainText('Personal Shopper fee₹299'); // 7% of ₹2,000 = ₹140, below the minimum
  await page.getByLabel(/^Product value/).fill('10000');
  await expect(express(page).getByTestId('all-in')).toContainText('Personal Shopper fee₹700');
  await expect(express(page).getByTestId('all-in')).toContainText('Forwarding & consolidation fee₹499');
  // Outside India: ₹9,518 + ₹700 + ₹499 = ₹10,717, no GST.
  await expect(express(page).getByTestId('all-in')).toContainText('₹10,717');
  // A customer in India: + 18% GST (₹1,929) = ₹12,646.
  await page.getByTestId('customer-in-india').getByLabel(/I live in India/).check();
  await expect(express(page).getByTestId('all-in')).toContainText('GST (18%)');
  await expect(express(page).getByTestId('all-in')).toContainText('₹1,929');
  await expect(express(page).getByTestId('all-in')).toContainText('₹12,646');
  // Economy (India Post parcel to Japan): ₹3,598 + ₹700 + ₹499 = ₹4,797, + 18% GST (₹863) = ₹5,660.
  await expect(economy(page).getByTestId('all-in')).toContainText('₹5,660');
});

test('a service with no price never shows an all-in total', async ({ page }) => {
  await page.goto('/shipping-calculator/?country=GB&weight=25'); // no Economy rate above 20 kg
  await page.getByRole('button', { name: 'Show estimate' }).click();
  await expect(economy(page).getByTestId('estimate-badge')).toHaveText('Quote required');
  await expect(economy(page).getByTestId('all-in')).toHaveCount(0);
  await expect(express(page).getByTestId('all-in')).toContainText('Forwarding & consolidation fee₹499');
});

test('a signed-in customer finds their name and e-mail already filled in on the quote form; a visitor does not', async ({ page, browser }) => {
  await open(page, 'GB');
  await expect(page.getByLabel(/^Your name/)).toHaveValue('');
  await expect(page.getByLabel(/^Email address/)).toHaveValue('');

  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul Nair/ }).click();
  await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();
  await open(customer, 'GB');
  await expect(customer.getByLabel(/^Your name/)).toHaveValue('Rahul Nair');
  await expect(customer.getByLabel(/^Email address/)).not.toHaveValue('');
  // What they type is never overwritten by the prefill.
  await customer.getByLabel(/^Your name/).fill('Someone Else');
  await customer.reload();
  await expect(customer.getByLabel(/^Your name/)).toHaveValue('Rahul Nair');
});

/**
 * BUG-006: the calculator page used to move its footer (CLS 0.27 at 1920x1080, 0.25 at 1440x900, 0.10 at 390x844) when the
 * form replaced its small loading fallback. The shift is only counted while the footer is in view, so check the sizes where it was.
 */
for (const [width, height] of [[1920, 1080], [1440, 900], [390, 844]] as const) {
  test(`the calculator page does not shift its layout while loading at ${width}x${height} (CLS < 0.1)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      (window as unknown as { __cls: number }).__cls = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as Array<{ value: number; hadRecentInput: boolean }>) {
          if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto('/shipping-calculator/');
    await expect(page.locator('#calc-form-title')).toBeVisible();
    await expect(page.getByTestId('calculator-skeleton')).toHaveCount(0); // the real calculator has replaced the placeholder
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { __cls: number }).__cls)).toBeLessThan(0.1);
  });
}
