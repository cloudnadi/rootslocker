import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * "Can I ship this?" — runs with the offline keyword classifier (HS_CLASSIFIER=keyword) and the
 * seeded dataset (rootslocker_seed_rules.json), where every rule is unverified: every result is ❓
 * until an admin verifies rules. The admin tests only verify the books and cosmetics rules, which the
 * public tests (also run on mobile) never check.
 */
const DISCLAIMER = 'This is an indicative result, not a guarantee. Customs and carrier rules change. We’ll confirm before you buy.';
const REVIEW = 'We need to check this';

async function check(page: Page, product: string, country?: string, quantity?: number) {
  await page.getByLabel('Product name, description or link').fill(product);
  if (country) await page.getByLabel('Shipping to').selectOption({ label: country });
  if (quantity) await page.getByLabel('Quantity').fill(String(quantity));
  await page.getByRole('button', { name: 'Check this product' }).click();
}

const result = (page: Page) => page.getByTestId('ship-check-result');
const status = (page: Page) => page.getByTestId('ship-check-status');

async function adminPage(browser: Browser) {
  const admin = await browser.newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /^Super Admin/ }).click();
  await admin.getByRole('navigation', { name: 'Admin' }).first().getByRole('link', { name: 'Can I Ship rules' }).click();
  await expect(admin.getByRole('heading', { level: 1, name: /Can I Ship This\?/ })).toBeVisible();
  return admin;
}

async function verify(admin: Page, ruleId: string) {
  await admin.getByTestId(`verify-${ruleId}`).click();
  await expect(admin.getByText('Rule marked verified with your name and today’s date.')).toBeVisible();
}

async function setStatus(admin: Page, ruleId: string, label: string) {
  await admin.getByTestId(`rule-${ruleId}`).getByRole('button', { name: 'Edit' }).click();
  const form = admin.getByTestId('rule-form');
  await form.getByLabel('Status', { exact: true }).selectOption({ label });
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Saved.')).toBeVisible();
}

test('power banks are not shippable to any country, in the same words as the calculator', async ({ page }) => {
  await page.goto('/can-i-ship-this/');
  await check(page, 'power bank 20000mAh', 'United Kingdom');
  await expect(page.getByTestId('ship-check-category')).toContainText('Lithium-ion power bank or loose battery');
  await expect(status(page)).toHaveText('We can’t ship this to United Kingdom');
  // The power bank's carrier rule is listed under "Carrier".
  await expect(result(page).getByTestId('group-carrier')).toContainText(/lithium|batter/i);
});

test('suggests a category and shows ❓ for every country while rules are unverified', async ({ page }) => {
  await page.goto('/can-i-ship-this/');
  await expect(page.getByRole('heading', { level: 1, name: 'Check if a product can be shipped before you buy it.' })).toBeVisible();
  await expect(page).toHaveTitle('Can I Ship This? Check a Product Before You Buy | RootsLocker');

  for (const [product, country, category, hs] of [
    ['Patanjali cow ghee 1L', 'Canada', 'Ghee (clarified butter)', '040590'],
    ['MDH garam masala', 'Australia', 'Mixed spices (masala)', '091091'],
    ['basmati rice 5kg', 'Japan', 'Rice (milled, e.g. basmati)', '100630'],
    ['khus khus 100g', 'United Arab Emirates', 'Poppy seeds', '120791'],
  ]) {
    await check(page, product!, country);
    await expect(page.getByTestId('ship-check-category')).toContainText(category!);
    await expect(page.getByTestId('ship-check-category')).toContainText(`HS code ${hs}`);
    await expect(status(page)).toHaveText(REVIEW);
    await expect(result(page)).toContainText('We’re still confirming some of the rules for this product.');
    await expect(page.getByTestId('ship-check-disclaimer')).toHaveText(DISCLAIMER);
    const href = await result(page).getByTestId('whatsapp-button').getAttribute('href');
    expect(href).toMatch(/^https:\/\/wa\.me\/917994972262\?text=/);
    const text = decodeURIComponent(href!.split('text=')[1]!);
    expect(text).toContain(`Product: ${product}`);
    expect(text).toContain(`HS ${hs}`);
    expect(text).toContain(`Destination: ${country}`);
    expect(text).toContain('❓');
  }
});

test('Germany and France use the EU rules; customers never choose "EU"', async ({ page }) => {
  await page.goto('/can-i-ship-this/');
  await expect(page.getByLabel('Shipping to').locator('option', { hasText: 'Germany' })).toHaveCount(1);
  const options = await page.getByLabel('Shipping to').locator('option').allTextContents();
  expect(options).toContain('Germany');
  expect(options).toContain('France');
  expect(options.some((o) => /^EU$|European Union/.test(o))).toBe(false);
  for (const country of ['Germany', 'France']) {
    await check(page, 'Patanjali cow ghee 1L', country);
    const customs = result(page).getByTestId('group-import');
    await expect(customs.getByTestId('rule-import.EU.dairy_ghee')).toBeVisible();
    await expect(customs).toContainText('EU rule');
  }
});

test('the customer can correct the category', async ({ page }) => {
  await page.goto('/can-i-ship-this/');
  await check(page, 'power bank 20000mAh', 'Japan');
  await page.getByText('Not the right category?').click();
  await page.getByTestId('category-select').selectOption({ label: 'Books and printed matter' });
  await expect(page.getByTestId('ship-check-category')).toContainText('Books and printed matter');
  await expect(result(page).getByTestId('rule-import.JP.books')).toBeVisible();
});

test('unclear products and unreadable links need review or a typed name, with the WhatsApp fallback', async ({ page }) => {
  await page.goto('/can-i-ship-this/?country=JP');
  await check(page, 'gift for my mother');
  await expect(status(page)).toHaveText(REVIEW);
  await expect(result(page)).toContainText('We’re not sure which category this product falls under.');
  await expect(result(page).getByTestId('whatsapp-button')).toBeVisible();

  await check(page, 'https://www.amazon.in/dp/B00XYZ123');
  await expect(page.getByText(/We couldn’t read that product page/).first()).toBeVisible();
  await expect(page.getByLabel('Product name, description or link')).toHaveValue('');

  await check(page, 'https://www.amazon.in/MDH-Garam-Masala-100g/dp/B00');
  await expect(page.getByTestId('ship-check-category')).toContainText('Mixed spices (masala)');
});

test('when the checker is down, it says so and offers WhatsApp', async ({ page }) => {
  await page.route('**/public/ship-check/classify', (route) => route.abort('failed'));
  await page.goto('/can-i-ship-this/?q=Patanjali%20cow%20ghee&country=JP');
  await expect(page.getByLabel('Product name, description or link')).toHaveValue('Patanjali cow ghee');
  await page.getByRole('button', { name: 'Check this product' }).click();
  const fallback = page.getByTestId('ship-check-fallback');
  await expect(fallback).toContainText('Something went wrong while checking.');
  await expect(fallback).toContainText(DISCLAIMER);
  expect(decodeURIComponent((await fallback.getByTestId('whatsapp-button').getAttribute('href'))!)).toContain('Product: Patanjali cow ghee');
});

test('verifying and editing rules changes results immediately, including the quantity limit', async ({ browser }) => {
  test.skip(test.info().project.name !== 'desktop', 'Changes shared rules; runs once.');
  const admin = await adminPage(browser);
  const shopper = await browser.newPage();
  await shopper.goto('/can-i-ship-this/');

  await check(shopper, 'Malayalam novel book', 'Japan');
  await expect(status(shopper)).toHaveText(REVIEW);

  await verify(admin, 'import.JP.books');
  await check(shopper, 'Malayalam novel book', 'Japan');
  await expect(status(shopper)).toHaveText('Allowed');

  await setStatus(admin, 'import.JP.books', 'Not allowed');
  await check(shopper, 'Malayalam novel book', 'Japan');
  await expect(status(shopper)).toHaveText('We can’t ship this to Japan');
  await expect(result(shopper)).toContainText('Books are generally allowed.'); // the rule's explanation
  await setStatus(admin, 'import.JP.books', 'Allowed'); // leave the shared data as it was

  // Lakme lipstick × 30 → ⚠️ with Japan's 24-per-item limit; the item is not blocked.
  await verify(admin, 'import.JP.cosmetics');
  await check(shopper, 'Lakme lipstick', 'Japan', 30);
  await expect(status(shopper)).toHaveText('Allowed, with limits');
  await expect(shopper.getByTestId('quantity-warning')).toHaveText('Japan allows up to 24 pieces per item; you have 30.');
});

test('the shopping list checks items, updates badges on destination and rule changes, and asks before requesting ❌ items', async ({ browser }) => {
  test.skip(test.info().project.name !== 'desktop', 'Signed-in flow runs once.');
  const customer = await browser.newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Aiko Menon/ }).click();
  await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();
  await customer.getByRole('link', { name: 'Shopping List' }).first().click();
  await expect(customer.getByRole('heading', { level: 1, name: 'My shopping list' })).toBeVisible();

  // Asked once, suggested from the default address (Japan).
  const picker = customer.getByTestId('destination-picker');
  await expect(picker.or(customer.getByTestId('list-destination'))).toBeVisible();
  if (await picker.isVisible()) {
    await expect(picker.getByRole('combobox')).toHaveValue('JP');
    await picker.getByRole('button', { name: 'Save' }).click();
  }
  await expect(customer.getByTestId('list-destination')).toHaveText('Shipping to Japan');

  const add = async (name: string) => {
    await customer.getByLabel('Product name or link').fill(name);
    await customer.getByRole('button', { name: 'Add to list' }).click();
  };
  const item = (name: string) => customer.getByTestId('list-item').filter({ hasText: name });
  await add('Malayalam novel book');
  await expect(item('Malayalam novel book')).toBeVisible(); // the form clears when the first add finishes: wait before typing the next
  await add('Patanjali cow ghee 1L');
  await expect(item('Patanjali cow ghee 1L')).toBeVisible();
  await expect(item('Malayalam novel book').getByTestId('item-badge')).toContainText('Allowed'); // verified in the previous test
  await expect(item('Patanjali cow ghee 1L').getByTestId('item-badge')).toContainText(REVIEW);
  await expect(customer.getByTestId('list-summary')).toContainText('allowed');

  // Tap a badge for the full result.
  await item('Patanjali cow ghee 1L').getByTestId('item-badge').click();
  await expect(item('Patanjali cow ghee 1L').getByTestId('ship-check-result')).toContainText('Destination customs');

  // A rule edit marks the item stale and re-checks it.
  const admin = await adminPage(browser);
  await setStatus(admin, 'import.JP.books', 'Not allowed');
  await customer.reload();
  await expect(item('Malayalam novel book').getByTestId('item-badge')).toContainText('Not allowed');

  // Changing the destination re-checks everything (Germany → EU rules, unverified → ❓).
  await customer.getByRole('button', { name: 'Change' }).click();
  await customer.getByTestId('destination-picker').getByRole('combobox').selectOption({ label: 'Germany' });
  await customer.getByTestId('destination-picker').getByRole('button', { name: 'Save' }).click();
  await expect(customer.getByTestId('list-destination')).toHaveText('Shipping to Germany');
  await expect(item('Malayalam novel book').getByTestId('item-badge')).toContainText(REVIEW);

  // Back to Japan; requesting a ❌ item needs confirmation, and nothing is removed.
  await customer.getByRole('button', { name: 'Change' }).click();
  await customer.getByTestId('destination-picker').getByRole('combobox').selectOption({ label: 'Japan' });
  await customer.getByTestId('destination-picker').getByRole('button', { name: 'Save' }).click();
  await expect(item('Malayalam novel book').getByTestId('item-badge')).toContainText('Not allowed');
  await item('Malayalam novel book').getByRole('checkbox').check();
  await item('Patanjali cow ghee 1L').getByRole('checkbox').check();
  await customer.getByRole('button', { name: 'Ask us to buy 2 items' }).click();
  await expect(customer.getByTestId('request-not-shippable')).toContainText('Malayalam novel book');
  const send = customer.getByRole('button', { name: 'Ask us to buy 2 items' }).last();
  await expect(send).toBeDisabled();
  await customer.getByLabel('I understand — send the request anyway.').check();
  await send.click();
  await expect(customer.getByText(/Sent as SR-\w+/)).toBeVisible();
  await expect(item('Malayalam novel book')).toContainText(/Requested in SR-/);

  // The ❓ ghee item is in the staff review queue.
  await admin.getByRole('tab', { name: 'Review queue' }).click();
  const queued = admin.getByTestId('flagged-item').filter({ hasText: 'Patanjali cow ghee 1L' });
  await expect(queued).toBeVisible();
  await queued.getByRole('combobox').selectOption({ label: 'Not shippable' });
  await queued.getByPlaceholder('Note').fill('Needs a dairy certificate');
  await queued.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Review saved.')).toBeVisible();
  await customer.reload();
  await expect(item('Patanjali cow ghee 1L')).toContainText('Checked by our team: Not shippable by RootsLocker');

  await admin.getByRole('tab', { name: 'Rules' }).click();
  await setStatus(admin, 'import.JP.books', 'Allowed'); // leave the shared data as it was
});

test('customers check shopping-request items and the team confirms the result', async ({ browser }) => {
  test.skip(test.info().project.name !== 'desktop', 'Signed-in flow runs once.');
  const customer = await browser.newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Aiko Menon/ }).click();
  await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();

  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill('Patanjali cow ghee 1L');
  await customer.getByRole('button', { name: 'Can this ship to Japan?' }).click();
  const widget = customer.getByTestId('item-ship-check');
  await expect(widget).toContainText(REVIEW);
  await expect(widget.getByRole('combobox')).toHaveValue('040590');
  await customer.getByRole('button', { name: 'Submit request' }).click();
  await expect(customer.getByText(/Request SR-\w+ submitted/)).toBeVisible();
  await expect(customer.getByText(/Ghee, butter, milk.*\(040590\)/).first()).toBeVisible();
  await expect(customer.getByText('Checked by you').first()).toBeVisible();

  const admin = await browser.newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /^Super Admin/ }).click();
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('link', { name: /^SR-/ }).first().click();
  const panel = admin.getByTestId('admin-ship-check').first();
  await expect(panel).toContainText('Ghee, butter, milk');
  await panel.getByRole('button', { name: 'Override…' }).click();
  await panel.getByLabel('Correct result').selectOption({ label: 'Allowed, with limits' });
  await panel.getByLabel('Note').fill('Fine in a sealed tin');
  await panel.getByLabel(/Visible to the customer/).check(); // staff notes stay internal unless switched on
  await panel.getByRole('button', { name: 'Save' }).click();
  await expect(panel).toContainText('Reviewed by our team');
  await expect(panel).toContainText('Note from our team: Fine in a sealed tin');

  await customer.reload();
  await expect(customer.getByText('Allowed, with limits').first()).toBeVisible();
  await expect(customer.getByText('Note from our team: Fine in a sealed tin')).toBeVisible();
});

/** BUG-013: a quantity of 0, -1 or 1.5 is stopped in the form, with a message and the focus on the field; no request is sent. */
test.describe('quantity field', () => {
  for (const bad of ['0', '-1', '1.5']) {
    test(`quantity ${bad}: inline message, focus on the field, no request`, async ({ page }) => {
      const sent: string[] = [];
      page.on('request', (r) => { if (r.url().includes('/public/ship-check/classify')) sent.push(r.postData() ?? ''); });
      await page.goto('/can-i-ship-this/');
      await page.getByLabel('Product name, description or link').fill('Patanjali cow ghee 1L');
      await page.getByLabel('Shipping to').selectOption({ label: 'Japan' });
      const qty = page.getByLabel('Quantity');
      await expect(qty).toHaveAttribute('step', '1');
      await qty.fill(bad);
      await page.getByRole('button', { name: 'Check this product' }).click();

      const message = page.getByTestId('quantity-error');
      await expect(message).toHaveText('Enter a whole number, 1 or more');
      await expect(qty).toBeFocused();
      await expect(qty).toHaveAttribute('aria-invalid', 'true');
      expect(await qty.getAttribute('aria-describedby')).toContain('quantity-error');
      await page.waitForTimeout(500);
      expect(sent).toEqual([]);

      // Fixing the number clears the message and the check goes through.
      await qty.fill('3');
      await expect(message).toHaveCount(0);
      await page.getByRole('button', { name: 'Check this product' }).click();
      await expect(result(page)).toBeVisible();
      expect(sent).toHaveLength(1);
      expect(JSON.parse(sent[0]!)).toMatchObject({ quantity: 3 });
    });
  }

  test('a blank quantity and a whole number still work as before', async ({ page }) => {
    await page.goto('/can-i-ship-this/');
    await check(page, 'Patanjali cow ghee 1L', 'Japan');
    await expect(result(page)).toBeVisible();
    await expect(page.getByTestId('quantity-error')).toHaveCount(0);
  });
});
