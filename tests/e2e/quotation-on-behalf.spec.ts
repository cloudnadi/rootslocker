import { expect, test, type Browser } from '@playwright/test';

/** The customer pays us directly without approving the quotation: staff approve it for them and record the payment. */
async function staff(browser: Browser, role: RegExp) {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: role }).click();
  await page.waitForURL(/\/admin\//);
  return page;
}

test('staff approve a quotation for a customer who paid directly', async ({ browser }) => {
  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Aiko/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill('Brass oil lamp');
  await customer.getByLabel('Product link').fill('https://example.com/lamp');
  await customer.getByLabel('Maximum budget (INR)').fill('4000');
  await customer.getByRole('button', { name: 'Submit request' }).click();
  const request = (await customer.getByText(/Request SR-\w+ submitted/).textContent())!.match(/SR-\w+/)![0];

  const admin = await staff(browser, /^Super Admin/);
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('link', { name: request }).click();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Product price (₹)').fill('3500');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();
  await admin.getByRole('link', { name: /^Q-/ }).first().click();
  const heading = admin.getByRole('heading', { level: 1, name: /^Quotation Q-/ });
  await expect(heading).toBeVisible();
  const detail = admin.url();

  // Operations can approve it, but only a person who may record payments is offered "Already received".
  const operations = await staff(browser, /^Operations/);
  await operations.goto(detail);
  await operations.getByRole('button', { name: 'Approve for the customer' }).click();
  await expect(operations.getByLabel('Payment', { exact: true })).toHaveValue('BANK_TRANSFER');
  await expect(operations.getByRole('option', { name: 'Already received' })).toHaveCount(0);

  await admin.getByRole('button', { name: 'Approve for the customer' }).click();
  await expect(admin.getByTestId('on-behalf-amounts')).toContainText('Customer pays');
  const approve = admin.getByRole('button', { name: 'Approve and record payment' });
  await admin.getByLabel('How they paid').selectOption('UPI');
  await admin.getByLabel('Payment reference').fill('436512');
  await admin.getByLabel('How the customer agreed').fill('Paid by UPI, confirmed on WhatsApp');
  await expect(approve).toBeDisabled();
  await admin.getByLabel(/^The customer agreed to this quotation and we have received ₹/).check();
  await approve.click();

  await expect(admin.getByText('Quotation approved and payment recorded.')).toBeVisible();
  await expect(admin.getByTestId('admin-quotation-history')).toContainText('Approved by staff for the customer');
  await expect(admin.getByTestId('admin-quotation-history')).toContainText('Paid by UPI, confirmed on WhatsApp');
  await expect(admin.getByRole('button', { name: 'Approve for the customer' })).toHaveCount(0);

  await customer.goto(`/account/quotations/view/${new URL(detail).search}`);
  await expect(customer.getByTestId('quotation-payment')).toContainText('Paid');
  await expect(customer.getByRole('button', { name: /Pay now|Approve/ })).toHaveCount(0);
});
