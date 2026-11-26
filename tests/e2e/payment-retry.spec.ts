import { expect, test } from '@playwright/test';

/**
 * When the payment gateway cannot start a payment at approval (an outage, wrong keys), the customer must still see a
 * failed payment, not an approved quotation that looks paid with no payment anywhere, and be able to try again.
 */
test.describe.configure({ mode: 'serial' });

const gateway = (down: boolean) => fetch('http://localhost:4200/control/orders-down', { method: 'POST', body: JSON.stringify({ down }) });

test.afterAll(async () => {
  await gateway(false);
});

test('a payment the gateway fails to start shows as failed, with "Try again" on the quotation and in Payments', async ({ browser }) => {
  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill('Payment retry test saree');
  await customer.getByRole('button', { name: 'Submit request' }).click();
  await expect(customer.getByText(/Request SR-\w+ submitted/)).toBeVisible();

  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('row').filter({ hasText: 'Payment retry test saree' }).getByRole('link', { name: /^SR-/ }).click();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Product price (₹)').fill('2000');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();

  await gateway(true);
  await customer.goto('/account/quotations/');
  await customer.getByRole('link', { name: /^Q-/ }).first().click();
  await customer.getByRole('button', { name: 'Approve & Pay' }).click();
  await customer.getByLabel(/I accept the Personal Shopping Terms/).check();
  await customer.getByRole('button', { name: 'Confirm approval' }).click();

  // Payments lists the failed attempt with its reason and a way to try again.
  await expect(customer.getByRole('heading', { name: 'Payments' })).toBeVisible();
  const failed = customer.getByRole('listitem').filter({ hasText: 'We could not start the payment' }).first();
  await expect(failed).toContainText('Failed');
  await expect(failed.getByRole('button', { name: 'Start a new payment' })).toBeVisible();

  // The quotation says where payment stands, not just "Approved".
  await customer.goBack();
  const status = customer.getByTestId('quotation-payment');
  await expect(status).toContainText('Failed');
  await expect(customer.getByText(/Approved, but the payment did not go through/)).toBeVisible();

  // Still down: trying again explains it and keeps the one payment.
  await customer.getByRole('button', { name: 'Try again' }).click();
  await expect(customer.getByText(/Still not working/)).toBeVisible();

  // Back up: trying again opens Payments with the same payment ready to pay.
  await gateway(false);
  await customer.getByRole('button', { name: 'Try again' }).click();
  await expect(customer.getByRole('heading', { name: 'Payments' })).toBeVisible();
  await expect(customer.getByRole('button', { name: /Pay now/ }).first()).toBeVisible();
});

/** Rahul asks for `product`; the team quotes ₹2,000 and sends it. Returns both pages, signed in. */
async function quotedRequest(browser: import('@playwright/test').Browser, product: string) {
  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill(product);
  await customer.getByRole('button', { name: 'Submit request' }).click();
  await expect(customer.getByText(/Request SR-\w+ submitted/)).toBeVisible();

  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('row').filter({ hasText: product }).getByRole('link', { name: /^SR-/ }).click();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Product price (₹)').fill('2000');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();
  return { customer, admin };
}

async function approveWhileDown(customer: import('@playwright/test').Page) {
  await gateway(true);
  await customer.goto('/account/quotations/');
  await customer.getByRole('link', { name: /^Q-/ }).first().click();
  await customer.getByRole('button', { name: 'Approve & Pay' }).click();
  await customer.getByLabel(/I accept the Personal Shopping Terms/).check();
  await customer.getByRole('button', { name: 'Confirm approval' }).click();
  await expect(customer.getByRole('heading', { name: 'Payments' })).toBeVisible();
  await gateway(false);
}

test('staff see the failed payment under "Needs attention" and start a new payment for the customer', async ({ browser }) => {
  const { customer, admin } = await quotedRequest(browser, 'Recovery start-payment saree');
  await approveWhileDown(customer);

  await admin.goto('/admin/payments/');
  const issues = admin.getByTestId('payment-issues');
  await expect(issues).toContainText('Needs attention');
  const card = issues.getByRole('listitem').filter({ hasText: 'Rahul' }).first();
  await expect(card).toContainText('We could not start the payment');
  await card.getByRole('button', { name: 'Start payment' }).click();
  await expect(admin.getByText(/is ready for the customer and they have been told/)).toBeVisible();

  await customer.goto('/account/payments/');
  await expect(customer.getByRole('button', { name: /Pay now/ }).first()).toBeVisible();
});

test('staff reopen the quotation, and the customer approves it again', async ({ browser }) => {
  const { customer, admin } = await quotedRequest(browser, 'Recovery reopen saree');
  await approveWhileDown(customer);

  await admin.goto('/admin/payments/');
  const card = admin.getByTestId('payment-issues').getByRole('listitem').filter({ hasText: 'Rahul' }).first();
  await card.getByRole('button', { name: 'Reopen quotation' }).click();
  await card.getByLabel(/Reason/).fill('Payment gateway was down when the customer approved');
  await card.getByRole('button', { name: 'Reopen', exact: true }).click();
  await expect(admin.getByText(/is open again and the customer has been told/)).toBeVisible();

  await customer.goto('/account/quotations/');
  await customer.getByRole('link', { name: /^Q-/ }).first().click();
  await expect(customer.getByText('Awaiting approval')).toBeVisible();
  await customer.getByRole('button', { name: 'Approve & Pay' }).click();
  await customer.getByLabel(/I accept the Personal Shopping Terms/).check();
  await customer.getByRole('button', { name: 'Confirm approval' }).click();
  await expect(customer.getByRole('heading', { name: 'Payments' })).toBeVisible();
  await expect(customer.getByRole('button', { name: /Pay now/ }).first()).toBeVisible();
});
