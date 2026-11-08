import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { FAKE_CHECKOUT, adminApi, newProjectContext, registerAccount, shot, type Account } from './helpers';

/**
 * C. Parcel forwarding: register 3 expected packages from different sellers → (a test fixture marks them received)
 * → the items appear in "Ready to ship".
 * D. Consolidation: select the 3 items → shipping request with fee preview → quotation created → approve → test payment →
 * statuses match on the locker, the item, the shipment and the dashboard.
 *
 * C and D are one story, so they share one signed-in browser and run in order. The customer lives in the UK, so the payment
 * is in GBP and goes through the payment provider's test-mode checkout (a stand-in that signs the result like Razorpay does).
 */
test.describe.configure({ mode: 'serial' });

const PACKAGES = [
  { seller: 'Amazon India', what: 'Cotton kurta set', courier: 'Delhivery', tracking: 'DL0001', grams: 600 },
  { seller: 'Myntra', what: 'Leather sandals', courier: 'Blue Dart', tracking: 'BD0002', grams: 900 },
  { seller: 'Flipkart', what: 'Stainless steel tiffin', courier: 'Flipkart/Ekart', tracking: 'EK0003', grams: 1200 },
];

let context: BrowserContext;
let page: Page;
let account: Account;
let itemIds: string[] = [];
let shipmentId = '';

test.beforeAll(async ({ browser }, info) => {
  context = await newProjectContext(browser, info);
  page = await context.newPage();
  await page.route('https://checkout.razorpay.com/v1/checkout.js', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_CHECKOUT }));
  account = await registerAccount(page, info, { tag: 'forward', country: 'GB', name: 'Priya Forwarder' });
});
test.afterAll(async () => context?.close());

test('C. three expected packages from different sellers become "Ready to ship" once received', async ({ request }, info) => {
  await page.goto('/account/packages/new/');
  const forms = page.getByTestId('package-form');
  for (const [i, p] of PACKAGES.entries()) {
    if (i > 0) await page.getByRole('button', { name: '+ Add another package' }).click();
    const f = forms.nth(i);
    await f.getByLabel('Seller').fill(p.seller);
    await f.getByLabel('Courier').selectOption({ label: p.courier });
    await f.getByLabel('Tracking number').fill(p.tracking);
    await f.getByLabel('Product description').fill(p.what);
  }
  await expect(forms).toHaveCount(3);
  await page.getByRole('button', { name: 'Register 3 packages' }).click();
  await expect(page.getByText('We registered 3 packages')).toBeVisible();

  // They wait in the locker as expected (not ready to ship)
  await page.goto('/account/locker/');
  const progress = page.getByTestId('progress-section');
  for (const p of PACKAGES) await expect(progress).toContainText(p.what);
  await expect(page.getByTestId('ready-count')).toHaveText('(0)');
  itemIds = await Promise.all(PACKAGES.map(async (p) => ((await progress.getByRole('link', { name: p.what }).getAttribute('href')) ?? '').split('id=')[1]!));
  expect(itemIds.every(Boolean)).toBe(true);

  // Test fixture: the warehouse team receives each parcel (the admin API with a local test token)
  for (const [i, p] of PACKAGES.entries()) {
    await adminApi(request, 'POST', '/admin/locker-items', { lockerId: account.lockerId, expectedItemId: itemIds[i], productName: p.what, weightGrams: p.grams, condition: 'GOOD', dimensions: { lengthCm: 30, widthCm: 20, heightCm: 10 } });
  }
  await page.goto('/account/locker/');
  await expect(page.getByTestId('ready-count')).toHaveText('(3)');
  const ready = page.getByTestId('ready-section');
  for (const p of PACKAGES) await expect(ready).toContainText(p.what);
  await shot(page, info, 'C-forwarding');
});

test('D. the three items are consolidated, quoted, approved and paid with a test payment, and every screen agrees', async ({ request }, info) => {
  test.setTimeout(120_000);
  // Select all three; the bar shows the weight and the consolidation fee before anything is requested
  await page.goto('/account/locker/?ship=1');
  await page.getByRole('checkbox', { name: /Select all \(3\)/ }).check();
  const bar = page.getByTestId('ship-bar');
  await expect(bar).toContainText('Ship 3 items · 2.70 kg · consolidation fee ₹299');
  await bar.getByRole('button', { name: 'Request shipping quote' }).click();

  // The shipping request: fee preview, then submit
  await expect(page).toHaveURL(/\/account\/shipments\/new\/\?items=/);
  await expect(page.getByText('Step 2 of 2')).toBeVisible();
  await expect(page.getByText('Forwarding & consolidation').first()).toBeVisible();
  await expect(page.getByText('₹299.00').first()).toBeVisible();
  await expect(page.getByText('2.70 kg').first()).toBeVisible();
  const acknowledge = page.getByLabel('I understand the shipping warnings above');
  if (await acknowledge.isVisible()) await acknowledge.check();
  await page.getByRole('main').getByRole('button', { name: 'Request shipping quote' }).click();
  await page.waitForURL(/\/account\/shipments\/view\/\?id=.+&created=1/);
  shipmentId = new URL(page.url()).searchParams.get('id')!;
  const shipmentNumber = (await page.getByRole('heading', { level: 1 }).innerText()).match(/SH-\w+/)![0];
  await expect(page.getByText('Consolidation requested').first()).toBeVisible();

  // Staff create and send the quotation (test fixture through the admin API)
  const detail = await adminApi<{ version: number }>(request, 'GET', `/admin/shipments/${shipmentId}`);
  await adminApi(request, 'PATCH', `/admin/shipments/${shipmentId}`, { expectedVersion: detail.version, status: 'PREPARING' });
  const quote = await adminApi<{ id: string; quotationNumber: string }>(request, 'POST', '/admin/quotations', { subjectType: 'SHIPMENT', subjectId: shipmentId, pricing: { applyPackagingFee: true, internationalShippingInr: 300_000, applyShippingHandlingFee: true }, carrierCode: 'DHL', serviceLevel: 'EXPRESS' });
  await adminApi(request, 'POST', `/admin/quotations/${quote.id}/send`);

  // The customer approves with explicit confirmation
  await page.goto('/account/quotations/');
  await page.getByRole('link', { name: quote.quotationNumber }).click();
  await expect(page.getByText('Total payable').first()).toBeVisible();
  await page.getByRole('button', { name: 'Approve & Pay' }).click();
  const confirm = page.getByRole('button', { name: 'Confirm approval' });
  await expect(confirm).toBeDisabled();
  await page.getByRole('checkbox').first().check();
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'Payments' })).toBeVisible();

  // Test payment: the payment provider's test-mode checkout
  const pay = page.getByRole('button', { name: /^Pay now · £\d+\.\d{2}/ }).first();
  await expect(pay).toBeVisible();
  await pay.click();
  await expect(page.getByText('Payment received. Thank you!')).toBeVisible();
  const opts = await page.evaluate(() => (window as unknown as { __razorpayOptions: Record<string, unknown> }).__razorpayOptions);
  expect(opts).toMatchObject({ key: 'rzp_test_e2e', currency: 'GBP' }); // test-mode key, never a live one

  // Every screen shows the same status
  await page.goto(`/account/shipments/view/?id=${shipmentId}`);
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
  await page.goto('/account/locker/');
  const progress = page.getByTestId('progress-section');
  for (const p of PACKAGES) {
    const card = progress.getByRole('listitem').filter({ hasText: p.what });
    await expect(card).toContainText('Paid'); // the item follows its shipment
    await expect(card).toContainText(`Shipment ${shipmentNumber}`);
    await expect(card).not.toContainText('Free storage until');
  }
  await expect(page.getByTestId('ready-count')).toHaveText('(0)');
  await page.getByTestId('progress-section').getByRole('link', { name: PACKAGES[0]!.what }).click();
  await expect(page.getByTestId('item-shipment')).toContainText(shipmentNumber);
  await expect(page.getByTestId('item-shipment')).toContainText('Paid');
  await page.goto('/account/');
  await expect(page.getByText('Ready to ship', { exact: true })).toBeVisible();
  await expect(page.getByText('3 in progress')).toBeVisible();
  // The dashboard counts this one shipment and this one payment. It groups Paid, Packed and Label created under "Preparing",
  // while the shipment and its items say "Paid": the counts agree, the words do not (reported as DEF-01 in docs/LAUNCH_QA_REPORT.md).
  const shipments = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Shipments', exact: true }) }).first();
  await expect(shipments).toContainText('Preparing1');
  await expect(shipments).toContainText('Quotation pending0');
  await expect(shipments).toContainText('Payment pending0');
  await expect(page.locator('section').filter({ has: page.getByRole('heading', { name: 'Payments', exact: true }) }).first()).toContainText('Paid1');
  info.annotations.push({ type: 'defect', description: 'DEF-01: the dashboard shows a Paid shipment under "Preparing" while the shipment and its items say "Paid"' });
  await shot(page, info, 'D-consolidation');
});
