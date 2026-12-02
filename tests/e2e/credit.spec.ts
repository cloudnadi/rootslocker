import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * RootsLocker Credit end to end: an admin switches credit on and adds some to a customer, who sees it in Account →
 * Rewards and uses it when approving a quotation. Credit is switched off again afterwards (even if a step fails), so the
 * other specs run with the default settings.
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

test.afterEach(async ({ browser }) => {
  const admin = await adminPage(browser);
  await setCredit(admin, false);
  await admin.context().close();
});

test('an admin adds credit; the customer sees it and uses it when approving a quotation', async ({ browser }) => {
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const admin = await adminPage(browser);
  await setCredit(admin, true);

  await admin.goto('/admin/customers/view/?id=local-customer-2');
  const adjust = admin.getByTestId('credit-adjust');
  await adjust.getByLabel('Amount (₹)').fill('500');
  await adjust.getByLabel(/Reason/).fill(`Sorry about the delay ${stamp}`);
  await adjust.getByRole('button', { name: 'Save adjustment' }).click();
  await expect(admin.getByText('Credit added. The customer has been told.')).toBeVisible();

  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/account/rewards/');
  await expect(customer.getByTestId('credit-history')).toContainText(`Sorry about the delay ${stamp}`);
  const before = Number((await customer.getByTestId('credit-available').textContent())!.replace(/[^\d.]/g, ''));
  expect(before).toBeGreaterThanOrEqual(500);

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
  await expect(customer.getByTestId('credit-available')).toBeVisible();
  const after = Number((await customer.getByTestId('credit-available').textContent())!.replace(/[^\d.]/g, ''));
  expect(after).toBeCloseTo(before - used, 2);
  await admin.context().close();
});
