import { expect, test, type Page } from '@playwright/test';

/**
 * Repacking options in the ship-selected step: prices from the pricing configuration, estimated effect on weight and shipping.
 * Read-only (nothing is requested), so it runs before locker-ship.spec.ts, which ships these seeded items.
 * The request itself is checked in locker-ship.spec.ts.
 */

async function signIn(page: Page) {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Aiko/ }).click();
  await page.waitForURL(/\/account\//);
}

async function openShipStep(page: Page, names: string[]) {
  const ready = page.getByTestId('ready-section');
  // If the list does not show the seeded items (a slow or failed first load), load the page again rather than wait out the test.
  await expect(async () => {
    await page.goto('/account/locker/?ship=1');
    for (const n of names) await expect(ready.getByRole('checkbox', { name: n })).toBeVisible({ timeout: 8_000 });
  }).toPass({ timeout: 60_000 });
  for (const n of names) await ready.getByRole('checkbox', { name: n }).check();
  await page.getByTestId('ship-bar').getByRole('button', { name: 'Request shipping quote' }).click();
  await expect(page).toHaveURL(/\/account\/shipments\/new\/\?items=/);
  await expect(page.getByTestId('repack-options')).toBeVisible();
}

const option = (page: Page, key: string) => page.getByTestId(`repack-${key}`);

test.describe.configure({ mode: 'serial' });

test.describe('the options and what they cost', () => {
  test('shows the three options with their prices from the pricing configuration', async ({ page }) => {
    await signIn(page);
    await openShipStep(page, ['Brass pooja lamp', 'Handloom cotton towels (set of 4)']);
    await expect(page.getByRole('group', { name: 'Repacking options (optional)' })).toBeVisible();
    await expect(page.getByTestId('repack-price-REMOVE_SELLER_BOXES')).toHaveText('+₹250 per shipment');
    await expect(page.getByTestId('repack-price-FRAGILE_PROTECTION')).toHaveText('+₹149 per item');
    await expect(page.getByTestId('repack-price-GIFT_PREPARATION')).toHaveText('+ from ₹199');
    await expect(option(page, 'REMOVE_SELLER_BOXES')).toContainText('Remove seller boxes');
    await expect(option(page, 'FRAGILE_PROTECTION')).toContainText('Extra protection for fragile items');
    await expect(option(page, 'GIFT_PREPARATION')).toContainText('Gift preparation');
    await expect(page.getByTestId('repack-options')).toContainText('Carriers charge by chargeable weight');
  });

  test('says how each option may change the weight (1.90 kg of items)', async ({ page }) => {
    await signIn(page);
    await openShipStep(page, ['Brass pooja lamp', 'Handloom cotton towels (set of 4)']);
    // -12% to -4% of 1,900 g = -228 g to -76 g
    await expect(page.getByTestId('repack-weight-REMOVE_SELLER_BOXES')).toHaveText('May make the parcel lighter by about 76 g to 228 g.');
    await expect(page.getByTestId('repack-weight-FRAGILE_PROTECTION')).toHaveText('Adds about 150 g to the weight for each protected item.');
    await expect(page.getByTestId('repack-weight-GIFT_PREPARATION')).toHaveText('Adds about 100 g to the weight.');
  });

  test('choosing options updates the summary: weight with the choices, the repacking fees and their total', async ({ page }) => {
    await signIn(page);
    await openShipStep(page, ['Brass pooja lamp', 'Handloom cotton towels (set of 4)']);
    await expect(page.getByText('With your repacking choices')).toHaveCount(0); // nothing chosen yet

    await page.getByRole('checkbox', { name: /Remove seller boxes/ }).check();
    await expect(page.getByTestId('repack-fees')).toContainText('Remove seller boxes');
    await expect(page.getByTestId('repack-fees')).toContainText('₹250.00');
    await expect(page.getByText('With your repacking choices')).toBeVisible();
    await expect(page.getByText(/about 1\.67 kg to 1\.82 kg/)).toBeVisible(); // 1,900 g -228 g / -76 g

    await page.getByRole('checkbox', { name: /Gift preparation/ }).check();
    await expect(page.getByTestId('repack-fees')).toContainText('Gift preparation (from)');
    await expect(page.getByTestId('repack-fees')).toContainText('₹199.00');
    await expect(page.getByTestId('repack-fees')).toContainText('₹449.00'); // 250 + 199
    await expect(page.getByText(/about 1\.77 kg to 1\.92 kg/)).toBeVisible(); // +100 g

    await page.getByRole('checkbox', { name: /Remove seller boxes/ }).uncheck();
    await expect(page.getByTestId('repack-fees')).not.toContainText('Remove seller boxes');
    await expect(page.getByTestId('repack-fees')).toContainText('₹199.00');
  });

  test('extra protection is per item: pick the items, and the fee follows', async ({ page }) => {
    await signIn(page);
    await openShipStep(page, ['Kanjivaram silk saree', 'Brass pooja lamp', 'Handloom cotton towels (set of 4)']);
    await page.getByRole('checkbox', { name: /Extra protection for fragile items/ }).check();
    const items = page.getByTestId('fragile-items');
    await expect(items).toBeVisible();
    const boxes = items.getByRole('checkbox');
    await expect(boxes).toHaveCount(3);
    await expect(page.getByTestId('fragile-total')).toContainText('3 items × ₹149 = ₹447'); // three items: all start protected
    await items.getByRole('checkbox', { name: 'Handloom cotton towels (set of 4)' }).uncheck();
    await expect(page.getByTestId('fragile-total')).toContainText('2 items × ₹149 = ₹298');
    await expect(page.getByTestId('repack-fees')).toContainText('Extra protection for 2 fragile items');
    await expect(page.getByTestId('repack-fees')).toContainText('₹298.00');
    // un-ticking every item switches the option off again
    await items.getByRole('checkbox', { name: 'Kanjivaram silk saree' }).uncheck();
    await items.getByRole('checkbox', { name: 'Brass pooja lamp' }).click(); // the list closes with its last item, so click rather than wait for a state
    await expect(page.getByRole('checkbox', { name: /Extra protection for fragile items/ })).not.toBeChecked();
    await expect(page.getByTestId('fragile-items')).toHaveCount(0);
    await expect(page.getByTestId('repack-fees')).toHaveCount(0);
  });

  test('the shipping estimate effect is shown when there is a price estimate', async ({ page }) => {
    await signIn(page);
    // Seed carriers have no Japan rate card, so serve an estimate with a rate to show the wording.
    await page.route('**/me/shipping-estimate', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      const lower = { min: -40_000, max: -40_000 };
      body.shippingOptions = [{ carrierName: 'DHL (sample)', amountInr: 340_000, estimatedDays: { min: 3, max: 6 } }];
      body.repack.options[0].shippingDeltaInr = lower;
      body.repack.options[1].shippingDeltaInr = { min: 0, max: 40_000 };
      body.repack.options[2].shippingDeltaInr = { min: 0, max: 0 };
      if (body.repack.selected.feeInr > 0) body.repack.selected = { ...body.repack.selected, shippingAmountInr: { min: 300_000, max: 300_000 }, shippingDeltaInr: lower };
      await route.fulfill({ json: body });
    });
    await openShipStep(page, ['Brass pooja lamp', 'Handloom cotton towels (set of 4)']);
    await expect(page.getByTestId('repack-shipping-REMOVE_SELLER_BOXES')).toHaveText('The estimated shipping may be about ₹400 lower.');
    await expect(page.getByTestId('repack-shipping-FRAGILE_PROTECTION')).toHaveText('The estimated shipping may be about ₹0 to ₹400 higher.');
    await expect(page.getByTestId('repack-shipping-GIFT_PREPARATION')).toHaveText('Unlikely to change the estimated shipping price.');
    await page.getByRole('checkbox', { name: /Remove seller boxes/ }).check();
    await expect(page.getByTestId('repack-shipping-summary')).toContainText('₹3,000.00');
    await expect(page.getByTestId('repack-shipping-summary')).toContainText('may be about ₹400 lower');
  });

  test('without a rate card for the route it says there is no shipping estimate rather than inventing one', async ({ page }) => {
    await signIn(page);
    await openShipStep(page, ['Brass pooja lamp', 'Handloom cotton towels (set of 4)']);
    await expect(page.getByTestId('repack-shipping-REMOVE_SELLER_BOXES')).toHaveText('There is no shipping estimate for this route yet.');
  });
});
