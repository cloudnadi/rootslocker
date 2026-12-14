import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * RootsLocker Credit end to end: an admin switches credit on and adds some to a customer, who sees it in Account →
 * Rewards and uses it when approving a quotation. The customer is newly registered, so the sample customers' data stays
 * as the other specs expect, and credit is switched off again afterwards (even if a step fails).
 */

async function adminPage(browser: Browser) {
  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  return admin;
}

async function setCredit(admin: Page, on: boolean) {
  await admin.goto('/admin/rewards/');
  const form = admin.getByTestId('rewards-settings');
  const toggle = form.getByLabel(/Credit is switched on/);
  if ((await toggle.isChecked()) === on) return;
  await toggle.setChecked(on);
  await form.getByRole('button', { name: 'Save settings' }).click();
  await expect(admin.getByText('Settings saved.')).toBeVisible();
}

/** Registers and onboards a new customer in Japan; returns their page, signed in on the dashboard. */
async function newCustomer(browser: Browser, name: string, email: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/register/');
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Country you live in').selectOption('JP');
  await page.getByLabel('Phone number').fill('+81 90 5555 0000');
  await page.getByLabel('Password', { exact: true }).fill('Credit-Test-1!');
  await page.getByLabel('Confirm password').fill('Credit-Test-1!');
  await page.getByLabel(/I agree to the Terms/).check();
  await page.getByRole('button', { name: 'Get my free India address' }).click();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify email' }).click();
  // Billing address first (required, shown on invoices), then the shipping address.
  await expect(page.getByRole('heading', { name: 'Your billing address' })).toBeVisible();
  await page.getByLabel('Recipient name').fill(name);
  await page.getByLabel('Postal code').fill('150-0003');
  await page.getByLabel('Address line 1').fill('3-3-3 Ebisu Billing');
  await page.getByLabel('City').fill('Shibuya-ku');
  await page.getByLabel('Prefecture').fill('Tokyo');
  await page.getByLabel('Phone').fill('+81 90 1111 2222');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Where should we ship your parcels?' })).toBeVisible();
  await page.getByLabel('Recipient name').fill(name);
  await page.getByLabel('Postal code').fill('150-0003');
  await page.getByLabel('Address line 1').fill('3-3-3 Ebisu');
  await page.getByLabel('City').fill('Shibuya-ku');
  await page.getByLabel('Prefecture').fill('Tokyo');
  await page.getByLabel('Phone').fill('+81 90 1111 2222');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Go to my dashboard' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`Namaste, ${name.split(' ')[0]}`) })).toBeVisible();
  return page;
}

test.afterEach(async ({ browser }) => {
  const admin = await adminPage(browser);
  await setCredit(admin, false);
  await admin.context().close();
});

test('an admin adds credit; the customer sees it and uses it when approving a quotation', async ({ browser }) => {
  const stamp = Date.now().toString(36);
  const email = `kavya.${stamp}@example.com`;
  const admin = await adminPage(browser);
  await setCredit(admin, true);
  const customer = await newCustomer(browser, 'Kavya Credit', email);

  await admin.goto('/admin/customers/');
  await admin.getByRole('search').getByLabel('Search').fill(email);
  await admin.getByRole('search').getByRole('button', { name: 'Search' }).click();
  await admin.getByRole('link', { name: 'Kavya Credit' }).click();
  const adjust = admin.getByTestId('credit-adjust');
  await adjust.getByLabel('Amount (₹)').fill('500');
  await adjust.getByLabel(/Reason/).fill(`Sorry about the delay ${stamp}`);
  await adjust.getByRole('button', { name: 'Save adjustment' }).click();
  await expect(admin.getByText('Credit added. The customer has been told.')).toBeVisible();

  await customer.goto('/account/rewards/');
  await expect(customer.getByTestId('credit-history')).toContainText(`Sorry about the delay ${stamp}`);
  await expect(customer.getByTestId('credit-available')).toHaveText('₹500.00');

  // A personal-shopping quotation: its fee is eligible, so up to 20% of it (after any offer) can be paid with credit.
  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill(`Credit kurta ${stamp}`);
  await customer.getByRole('button', { name: 'Submit request' }).click();
  await expect(customer.getByText(/Request SR-\w+ submitted/)).toBeVisible();
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('row').filter({ hasText: stamp }).getByRole('link', { name: /^SR-/ }).click();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Product price (₹)').fill('4000');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();

  await customer.goto('/account/quotations/');
  await customer.getByRole('link', { name: /^Q-/ }).first().click();
  await customer.getByRole('button', { name: 'Approve & Pay' }).click();
  const credit = customer.getByTestId('credit-use');
  const option = credit.getByLabel(/^Use ₹[\d,.]+ of my RootsLocker Credit/);
  await expect(option).toBeVisible();
  const used = Number((await credit.textContent())!.match(/Use ₹([\d,.]+)/)![1]!.replace(/,/g, ''));
  expect(used).toBeGreaterThan(0);
  await option.check();
  await expect(credit.getByTestId('credit-payable')).toBeVisible();
  await customer.getByLabel(/I accept the/).check();
  await customer.getByRole('button', { name: 'Confirm approval' }).click();
  await customer.waitForURL(/\/account\/payments\//);
  await customer.goBack();
  await expect(customer.getByTestId('quotation-credit')).toContainText(used.toFixed(2));

  await customer.goto('/account/rewards/');
  await expect(customer.getByTestId('credit-available')).toHaveText(`₹${(500 - used).toFixed(2)}`);
  await customer.context().close();
  await admin.context().close();
});
