import { expect, test, type Browser } from '@playwright/test';

/** Staff cancel a quotation, then a Super Admin deletes it: it leaves the staff list and the customer's account. */
async function staff(browser: Browser, role: RegExp) {
  const page = await (await browser.newContext()).newPage();
  page.on('dialog', (d) => void d.accept());
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: role }).click();
  await page.waitForURL(/\/admin\//);
  return page;
}

test('a super admin deletes a cancelled quotation; operations cannot', async ({ browser }) => {
  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Aiko/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill('Channapatna toy set');
  await customer.getByLabel('Product link').fill('https://example.com/toys');
  await customer.getByLabel('Maximum budget (INR)').fill('3000');
  await customer.getByRole('button', { name: 'Submit request' }).click();
  const request = (await customer.getByText(/Request SR-\w+ submitted/).textContent())!.match(/SR-\w+/)![0];

  const admin = await staff(browser, /^Super Admin/);
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('link', { name: request }).click();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Product price (₹)').fill('2500');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();
  const link = admin.getByRole('link', { name: /^Q-/ }).first();
  const number = (await link.textContent())!.trim();
  await link.click();
  await expect(admin.getByRole('heading', { level: 1, name: `Quotation ${number}` })).toBeVisible();
  const detail = admin.url();

  // The PDF of what the customer was sent, from the quotation, the list and the customer's page.
  const [fromPage] = await Promise.all([admin.waitForEvent('download'), admin.getByRole('button', { name: `Download PDF ${number}` }).click()]);
  expect(fromPage.suggestedFilename()).toBe(`RootsLocker-quotation-${number}.pdf`);
  await admin.goto('/admin/quotations/');
  const [fromList] = await Promise.all([admin.waitForEvent('download'), admin.getByRole('button', { name: `Download ${number}` }).click()]);
  expect(fromList.suggestedFilename()).toBe(`RootsLocker-quotation-${number}.pdf`);
  await admin.goto(detail);
  await admin.locator('main a[href*="/admin/customers/view"]').first().click();
  const onCustomer = admin.getByRole('button', { name: `Download ${number}` });
  const [fromCustomer] = await Promise.all([admin.waitForEvent('download'), onCustomer.click()]);
  expect(fromCustomer.suggestedFilename()).toBe(`RootsLocker-quotation-${number}.pdf`);
  await admin.goto(detail);

  // Not offered until the quotation is cancelled.
  await expect(admin.getByRole('button', { name: 'Cancel quotation' })).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'Delete this quotation' })).toHaveCount(0);
  await admin.getByRole('button', { name: 'Cancel quotation' }).click();
  await expect(admin.getByText('Quotation cancelled.')).toBeVisible();
  await expect(admin.getByRole('heading', { name: 'Delete this quotation' })).toBeVisible();

  const operations = await staff(browser, /^Operations/);
  await operations.goto(detail);
  await expect(operations.getByRole('heading', { level: 1, name: `Quotation ${number}` })).toBeVisible();
  await expect(operations.getByRole('heading', { name: 'Delete this quotation' })).toHaveCount(0);

  await admin.goto('/admin/quotations/');
  await admin.getByRole('row').filter({ hasText: number }).getByRole('link', { name: 'Delete' }).click();
  await admin.getByRole('button', { name: 'Check what would be deleted' }).click();
  const confirm = admin.getByRole('button', { name: 'Delete permanently' });
  await expect(confirm).toBeDisabled();
  await admin.getByLabel('Reason').fill('Quoted for the wrong product');
  await admin.getByLabel(`Type ${number} to confirm`).fill(number);
  await confirm.click();

  await admin.waitForURL(/\/admin\/quotations\/$/);
  await expect(admin.getByRole('heading', { level: 1, name: 'Quotations' })).toBeVisible();
  await expect(admin.getByRole('table').or(admin.getByText('None'))).toBeVisible();
  await expect(admin.getByRole('link', { name: number })).toHaveCount(0);

  await customer.goto('/account/quotations/');
  await expect(customer.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(customer.getByRole('link', { name: number })).toHaveCount(0);
});
