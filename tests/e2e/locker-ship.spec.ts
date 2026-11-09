import { expect, test, type Page } from '@playwright/test';

/**
 * Locker → select → request a shipping quote (local seed data only; nothing is paid).
 * Aiko's locker is seeded with three items ready to ship, one parcel still being checked in and one expected package.
 */
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Aiko/ }).click();
  await page.waitForURL(/\/account\//);
}

const bar = (page: Page) => page.getByTestId('ship-bar');

test('the locker splits ready items from the rest and lets you select them', async ({ page }) => {
  await signIn(page);
  await page.goto('/account/locker/');
  await expect(page.getByTestId('ready-count')).toHaveText('(3)');
  const ready = page.getByTestId('ready-section');
  for (const name of ['Kanjivaram silk saree', 'Brass pooja lamp', 'Handloom cotton towels (set of 4)']) await expect(ready.getByRole('checkbox', { name })).toBeVisible();
  // Parcels still being checked in or expected are listed apart, with no checkbox.
  const progress = page.getByTestId('progress-section');
  await expect(progress).toContainText('Malayalam novels (3 books)');
  await expect(progress.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByTestId('history-section')).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);

  await ready.getByRole('checkbox', { name: 'Kanjivaram silk saree' }).check();
  await ready.getByRole('checkbox', { name: 'Brass pooja lamp' }).check();
  await expect(bar(page)).toContainText('Ship 2 items · 2.10 kg · consolidation fee ₹299'); // the plan fee from the pricing config (the local seed charges ₹299)
  await expect(bar(page).getByRole('button', { name: 'Request shipping quote' })).toBeVisible();

  await page.getByRole('checkbox', { name: /Select all \(3\)/ }).check();
  await expect(bar(page)).toContainText('Ship 3 items · 2.80 kg');
  await page.getByRole('checkbox', { name: /Select all \(3\)/ }).uncheck();
  await expect(bar(page)).toHaveCount(0);
  await ready.getByRole('checkbox', { name: 'Brass pooja lamp' }).check();
  await expect(bar(page)).toContainText('Ship 1 item · 1.20 kg');
});

test('"Request shipping" on the Shipments page leads to the selection', async ({ page }) => {
  await signIn(page);
  await page.goto('/account/shipments/');
  await page.getByRole('main').getByRole('link', { name: 'Request shipping' }).first().click();
  await expect(page).toHaveURL(/\/account\/locker\/\?ship=1$/);
  await expect(page.getByText('Choose the packages you want to ship together, then request a shipping quote.')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Ready to ship/ })).toBeFocused();
});

test('with nothing ready to ship, the Shipments page hides "Request shipping" and explains why', async ({ page }) => {
  await signIn(page);
  await page.route('**/me/locker/items', (route) => route.fulfill({ json: { items: [] } }));
  await page.goto('/account/shipments/');
  const note = page.getByTestId('nothing-ready');
  await expect(note).toContainText('Nothing is ready to ship yet – items appear here after they reach our hub.');
  await expect(note.getByRole('link', { name: 'Register an expected package' })).toHaveAttribute('href', '/account/packages/new/');
  await expect(page.getByRole('main').getByRole('link', { name: 'Request shipping' })).toHaveCount(0);
});

test('select two items, choose address, speed, repack and insurance, then request the quote (no payment)', async ({ page }) => {
  await signIn(page);
  await page.goto('/account/locker/?ship=1');
  const ready = page.getByTestId('ready-section');
  await ready.getByRole('checkbox', { name: 'Brass pooja lamp' }).check();
  await ready.getByRole('checkbox', { name: 'Handloom cotton towels (set of 4)' }).check();
  await expect(bar(page)).toContainText('Ship 2 items · 1.90 kg · consolidation fee ₹299');
  await bar(page).getByRole('button', { name: 'Request shipping quote' }).click();

  await expect(page).toHaveURL(/\/account\/shipments\/new\/\?items=/);
  await expect(page.getByText('Step 2 of 2')).toBeVisible();
  await expect(page.getByText('Brass pooja lamp')).toBeVisible();
  await page.getByText('Express (faster)', { exact: true }).click();
  await page.getByLabel(/I am interested in insurance/).check();
  await page.getByRole('checkbox', { name: /Remove seller boxes/ }).check();
  await page.getByRole('checkbox', { name: /Gift preparation/ }).check();
  const [req] = await Promise.all([
    page.waitForRequest((r) => r.url().includes('/me/consolidations')),
    page.getByRole('main').getByRole('button', { name: 'Request shipping quote' }).click(),
  ]);
  expect(req.postDataJSON()).toMatchObject({ servicePreference: 'EXPRESS', insuranceInterest: true, repack: true, repackOptions: { removeSellerBoxes: true, fragileItemIds: [], giftPreparation: true } });
  await expect(page).toHaveURL(/\/account\/shipments\/view\/\?id=.*created=1/);
  await expect(page.getByText(/Shipping request SH-\w+ received/).or(page.getByText(/SH-\w+/)).first()).toBeVisible();
  await expect(page.getByText('Your choices')).toBeVisible();
  // What was chosen, with the fee the customer was shown (250 + from 199)
  await expect(page.getByText(/Repacking: Remove seller boxes, Gift preparation \(estimated ₹449\.00\)/)).toBeVisible();
  await expect(page.getByText(/Express/).first()).toBeVisible();
  const shipmentNumber = (await page.getByRole('heading', { level: 1 }).innerText()).match(/SH-\w+/)![0];

  // Back in the locker: those two items are in progress and follow their shipment; one item is still ready.
  await page.goto('/account/locker/');
  await expect(page.getByTestId('ready-count')).toHaveText('(1)');
  const lamp = page.getByTestId('progress-section').getByRole('listitem').filter({ hasText: 'Brass pooja lamp' });
  await expect(lamp).toContainText('Consolidation requested');
  await expect(lamp).toContainText(`Shipment ${shipmentNumber}`);
  await expect(lamp).not.toContainText('Free storage until');
  await expect(lamp).toContainText('We will review your items and prepare a quotation.');

  // The dashboard counts the same ready item the locker lists.
  await page.goto('/account/');
  const label = page.getByText('Ready to ship', { exact: true });
  await expect(label).toBeVisible();
  await expect(label.locator('xpath=following-sibling::p[1]')).toHaveText('1');
  await expect(label.locator('xpath=following-sibling::p[2]')).toContainText('3 in progress');
});

test('an item page shows a short reference, a breadcrumb, its shipment and an honest photo message', async ({ page }) => {
  await signIn(page);
  await page.goto('/account/locker/');
  await page.getByTestId('progress-section').getByRole('link', { name: 'Brass pooja lamp' }).click();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('My Locker');
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'My Locker' })).toHaveAttribute('href', '/account/locker/');
  await expect(page.getByTestId('item-reference')).toContainText(/Reference\s+\S+/);
  await expect(page.getByTestId('item-reference')).toContainText('Item ID:');
  await expect(page.getByTestId('item-shipment')).toContainText(/SH-\w+/);
  await expect(page.getByText('Free storage until')).toHaveCount(0);
  // A received parcel with no photos yet: not "once your package has been received".
  await expect(page.getByTestId('no-photos')).toContainText('No photos for this parcel yet.');
  await expect(page.getByText('once your package has been received')).toHaveCount(0);
  await expect(page.getByText('What happens next')).toBeVisible();
  await expect(page.getByText('We will review your items and prepare a quotation.')).toBeVisible();
});

test('empty state: with nothing ready, the locker says so and links to expected packages', async ({ page }) => {
  await signIn(page);
  await page.route('**/me/locker/items', (r) => r.fulfill({ json: { items: [] } }));
  await page.goto('/account/locker/');
  await expect(page.getByText('Nothing ready to ship yet. Parcels appear here once they reach our hub.')).toBeVisible();
  await expect(page.getByTestId('ready-section').getByRole('link', { name: 'Register an expected package' })).toHaveAttribute('href', '/account/packages/new/');
});
