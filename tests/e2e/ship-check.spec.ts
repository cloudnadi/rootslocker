import { expect, test, type Page } from '@playwright/test';

/**
 * "Can I ship this?" — runs with the offline keyword classifier (HS_CLASSIFIER=keyword) and the
 * seeded starter rules, which are all unverified: every result is "Needs review" until an
 * admin verifies the rules. The admin test only touches the books rules (chapter 49).
 */
const DISCLAIMER = 'This is an indicative result, not a guarantee. Customs and carrier rules can change. We’ll confirm before you buy.';

async function check(page: Page, product: string) {
  await page.getByLabel('Product name, description or link').fill(product);
  await page.getByRole('button', { name: 'Check this product' }).click();
}

const result = (page: Page) => page.getByTestId('ship-check-result');

test('suggests a category for common products and shows "needs review" while rules are unverified', async ({ page }) => {
  await page.goto('/can-i-ship-this/');
  await expect(page.getByRole('heading', { level: 1, name: 'Check if a product can be shipped before you buy it.' })).toBeVisible();
  await expect(page).toHaveTitle('Can I Ship This? Check a Product Before You Buy | RootsLocker');

  for (const [product, category, hs] of [
    ['Patanjali cow ghee 1L', 'Ghee (clarified butter)', '040590'],
    ['Himalaya neem face wash', 'Face wash (skin cleanser)', '340130'],
    ['MDH garam masala', 'Mixed spices (masala)', '091091'],
    ['basmati rice 5kg', 'Rice (milled, e.g. basmati)', '100630'],
    ['power bank 20000mAh', 'Lithium-ion power bank (battery)', '850760'],
  ]) {
    await check(page, product!);
    await expect(page.getByTestId('ship-check-category')).toContainText(category!);
    await expect(page.getByTestId('ship-check-category')).toContainText(`HS code ${hs}`);
    await expect(page.getByTestId('ship-check-verdict')).toHaveText('Needs review');
    await expect(result(page)).toContainText('We’re still confirming the rules for this category.');
    await expect(page.getByTestId('ship-check-disclaimer')).toHaveText(DISCLAIMER);
    const href = await result(page).getByTestId('whatsapp-button').getAttribute('href');
    expect(href).toMatch(/^https:\/\/wa\.me\/917306813737\?text=/);
    const text = decodeURIComponent(href!.split('text=')[1]!);
    expect(text).toContain(`Product: ${product}`);
    expect(text).toContain(`HS ${hs}`);
    expect(text).toContain('Destination: Japan');
    expect(text).toContain('❓ Needs review');
  }
});

test('lets the customer pick another category', async ({ page }) => {
  await page.goto('/can-i-ship-this/');
  await check(page, 'power bank 20000mAh');
  await page.getByRole('button', { name: /Charger or power adapter/ }).click();
  await expect(page.getByTestId('ship-check-category')).toContainText('HS code 850440');
  const href = await result(page).getByTestId('whatsapp-button').getAttribute('href');
  expect(decodeURIComponent(href!)).toContain('HS 850440');
});

test('unclear products and unreadable links need review or a typed name, with the WhatsApp fallback', async ({ page }) => {
  await page.goto('/can-i-ship-this/');
  await check(page, 'gift for my mother');
  await expect(page.getByTestId('ship-check-verdict')).toHaveText('Needs review');
  await expect(result(page)).toContainText('We’re not sure which category this product falls under.');
  await expect(result(page).getByTestId('whatsapp-button')).toBeVisible();

  await check(page, 'https://www.amazon.in/dp/B00XYZ123');
  await expect(page.getByText(/We couldn’t read that product page/)).toBeVisible();
  await expect(page.getByLabel('Product name, description or link')).toHaveValue('');

  await check(page, 'https://www.amazon.in/MDH-Garam-Masala-100g/dp/B00');
  await expect(page.getByTestId('ship-check-category')).toContainText('Mixed spices (masala)');
});

test('when the checker is down, it says so and offers WhatsApp', async ({ page }) => {
  await page.route('**/public/ship-check/classify', (route) => route.abort('failed'));
  await page.goto('/can-i-ship-this/?q=Patanjali%20cow%20ghee');
  await expect(page.getByLabel('Product name, description or link')).toHaveValue('Patanjali cow ghee');
  await page.getByRole('button', { name: 'Check this product' }).click();
  const fallback = page.getByTestId('ship-check-fallback');
  await expect(fallback).toContainText('Something went wrong while checking.');
  await expect(fallback).toContainText(DISCLAIMER);
  expect(decodeURIComponent((await fallback.getByTestId('whatsapp-button').getAttribute('href'))!)).toContain('Product: Patanjali cow ghee');
});

test('an admin rule edit changes search results immediately', async ({ browser }) => {
  test.skip(test.info().project.name !== 'desktop', 'Changes shared rules; runs once.');
  const admin = await browser.newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /^Super Admin/ }).click();
  await admin.getByRole('navigation', { name: 'Admin' }).first().getByRole('link', { name: 'Can I Ship rules' }).click();
  await expect(admin.getByRole('heading', { level: 1, name: /Can I Ship This\?/ })).toBeVisible();

  async function setRule(testId: string, status: 'Allowed' | 'Prohibited') {
    await admin.getByTestId(testId).getByRole('button', { name: 'Edit' }).click();
    const form = admin.getByTestId('rule-form');
    await form.getByLabel('Status').selectOption({ label: status });
    await form.getByLabel(/^Verified/).check();
    await form.getByRole('button', { name: 'Save rule' }).click();
    await expect(admin.getByText('Rule saved.')).toBeVisible();
  }
  await setRule('rule-EXPORT-IN-49', 'Allowed');
  await setRule('rule-IMPORT-JP-49', 'Allowed');

  const shopper = await browser.newPage();
  await shopper.goto('/can-i-ship-this/');
  await check(shopper, 'Malayalam novel book');
  await expect(shopper.getByTestId('ship-check-verdict')).toHaveText('Allowed');

  await setRule('rule-IMPORT-JP-49', 'Prohibited');
  await check(shopper, 'Malayalam novel book');
  await expect(shopper.getByTestId('ship-check-verdict')).toHaveText('Not allowed');
  await expect(result(shopper)).toContainText('Books are accepted.'); // the verified rule's explanation

  await setRule('rule-IMPORT-JP-49', 'Allowed'); // leave the shared data as it was
});

test('customers check shopping-request items and the team confirms the result', async ({ browser }) => {
  test.skip(test.info().project.name !== 'desktop', 'Signed-in flow runs once.');
  const customer = await browser.newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Aiko Menon/ }).click();
  await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();

  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill('Himalaya neem face wash');
  await customer.getByRole('button', { name: 'Can this ship to Japan?' }).click();
  const widget = customer.getByTestId('item-ship-check');
  await expect(widget).toContainText('Needs review');
  await expect(widget.getByRole('combobox')).toHaveValue('340130');
  await customer.getByRole('button', { name: 'Submit request' }).click();
  await expect(customer.getByText(/Request SR-\w+ submitted/)).toBeVisible();
  await expect(customer.getByText('Face wash (skin cleanser) (340130)')).toBeVisible();
  await expect(customer.getByText('Checked by you')).toBeVisible();

  const admin = await browser.newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /^Super Admin/ }).click();
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('link', { name: /^SR-/ }).first().click();
  const panel = admin.getByTestId('admin-ship-check').first();
  await expect(panel).toContainText('Face wash (skin cleanser)');
  await panel.getByRole('button', { name: 'Override…' }).click();
  await panel.getByLabel('Correct result').selectOption({ label: 'Allowed with limits' });
  await panel.getByLabel('Note').fill('Fine within 24 units');
  await panel.getByRole('button', { name: 'Save' }).click();
  await expect(panel).toContainText('Reviewed by our team');
  await expect(panel).toContainText('Note from our team: Fine within 24 units');

  await customer.reload();
  await expect(customer.getByText('Allowed with limits')).toBeVisible();
  await expect(customer.getByText('Note from our team: Fine within 24 units')).toBeVisible();
});
