import { expect, test, type Page } from '@playwright/test';

/**
 * Offers and discount codes: an offer manager creates a code in Admin → Offers; a customer applies it to a Shop order
 * and pays the discounted amount. Local seed data only; nothing is charged.
 */
test.describe.configure({ mode: 'serial' });

/**
 * Clicks "Place order". Food in the cart may first ask the customer to acknowledge shipping warnings: wait for the
 * server's answer (the warnings, or `outcome`), and if it is the warnings, tick them and place the order again.
 */
async function placeOrder(page: Page, outcome = page.getByText(/Order ORD-\w+ placed/)) {
  await page.getByRole('button', { name: 'Place order' }).click();
  const ack = page.getByLabel('I have read the shipping warnings above');
  await expect(ack.or(outcome)).toBeVisible();
  if (await ack.isVisible()) {
    await ack.check();
    await page.getByRole('button', { name: 'Place order' }).click();
  }
}

test('an admin creates a Shop discount code and a customer pays the discounted amount', async ({ browser }) => {
  // A new code each run, so the test also passes against an API server reused from an earlier run.
  const code = `CHIPS${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();

  await admin.goto('/admin/offers/');
  await expect(admin.getByRole('heading', { name: 'Offers & codes' })).toBeVisible();
  await expect(admin.getByRole('cell', { name: /WELCOMEHOME/ })).toBeVisible(); // the sample welcome offer
  await admin.getByRole('button', { name: '+ New offer' }).click();
  const editor = admin.getByTestId('offer-editor');
  await editor.getByLabel('Name (for staff)').fill('Banana chips launch');
  await editor.getByLabel(/Code customers type/).fill(code.toLowerCase());
  await editor.getByLabel('Percent off').fill('20');
  // Shop products are RootsLocker's own sales, so this campaign covers the product price.
  await editor.getByLabel(/Product price/).check();
  await editor.getByLabel('Shop orders').check();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Offer saved.')).toBeVisible();
  await expect(admin.getByRole('cell', { name: new RegExp(code) })).toBeVisible();

  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Aiko/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/shop/kerala-banana-chips/');
  await expect(customer.getByTestId('product-detail')).toHaveAttribute('data-live', 'true');
  await customer.getByRole('button', { name: 'Add to cart' }).click();
  await customer.goto('/shop/cart/');

  const offer = customer.getByTestId('offer-code');
  await offer.getByLabel('Discount code').fill('NOTACODE');
  await offer.getByRole('button', { name: 'Apply' }).click();
  await expect(offer.getByText('This code is not valid. Check the spelling and try again.')).toBeVisible();

  await offer.getByLabel('Discount code').fill(code.toLowerCase());
  await offer.getByRole('button', { name: 'Apply' }).click();
  await expect(offer.getByTestId('offer-applied')).toContainText(`Offer ${code} applied`);
  await expect(offer.getByTestId('offer-discount')).toHaveText(/69\.80/); // 20% of ₹349
  await expect(offer.getByTestId('offer-payable')).toHaveText(/279\.20/);

  await placeOrder(customer);
  await expect(customer.getByText(/Order ORD-\w+ placed/)).toBeVisible();

  await customer.goto('/account/payments/');
  await expect(customer.getByText(/279\.20/).first()).toBeVisible();

  await admin.goto('/admin/offers/');
  await expect(admin.getByRole('row').filter({ hasText: code })).toContainText('1 awaiting payment');
});

test('when a code stops applying before the customer confirms, they can still place the order at full price', async ({ browser }) => {
  const code = `PAUSE${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  await admin.goto('/admin/offers/');
  await admin.getByRole('button', { name: '+ New offer' }).click();
  const editor = admin.getByTestId('offer-editor');
  await editor.getByLabel('Name (for staff)').fill('Paused before checkout');
  await editor.getByLabel(/Code customers type/).fill(code);
  await editor.getByLabel('Percent off').fill('10');
  await editor.getByLabel(/Product price/).check();
  await editor.getByLabel('Shop orders').check();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Offer saved.')).toBeVisible();

  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/shop/kerala-banana-chips/');
  await expect(customer.getByTestId('product-detail')).toHaveAttribute('data-live', 'true');
  await customer.getByRole('button', { name: 'Add to cart' }).click();
  await customer.goto('/shop/cart/');
  const offer = customer.getByTestId('offer-code');
  await offer.getByLabel('Discount code').fill(code);
  await offer.getByRole('button', { name: 'Apply' }).click();
  await expect(offer.getByTestId('offer-applied')).toContainText(`Offer ${code} applied`);

  // The offer is paused while the customer is on the page.
  await admin.getByRole('row').filter({ hasText: code }).getByRole('button', { name: 'Edit' }).click();
  await admin.getByTestId('offer-editor').getByLabel('Status').selectOption('PAUSED');
  await admin.getByTestId('offer-editor').getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Offer saved.')).toBeVisible();

  const refused = customer.getByText('This code is not available at the moment.');
  await placeOrder(customer, refused);
  await expect(refused).toBeVisible();
  await expect(offer.getByTestId('offer-applied')).toHaveCount(0); // the code is dropped, not retried
  // The shipping warnings are already acknowledged: one click places the order.
  await customer.getByRole('button', { name: 'Place order' }).click();
  await expect(customer.getByText(/Order ORD-\w+ placed/)).toBeVisible();
});

test('BUG-020: after approving with a code, the quotation shows the discount and what is payable', async ({ browser }) => {
  const code = `QUOTE${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  await admin.goto('/admin/offers/');
  await admin.getByRole('button', { name: '+ New offer' }).click();
  const editor = admin.getByTestId('offer-editor');
  await editor.getByLabel('Name (for staff)').fill('Quotation discount test');
  await editor.getByLabel(/Code customers type/).fill(code);
  await editor.getByLabel('Type', { exact: true }).selectOption('FIXED');
  await editor.getByLabel('Amount off (₹)').fill('500');
  await editor.getByLabel(/Product price/).check();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Offer saved.')).toBeVisible();

  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill(`Quotation discount saree ${code}`);
  await customer.getByRole('button', { name: 'Submit request' }).click();
  await expect(customer.getByText(/Request SR-\w+ submitted/)).toBeVisible();

  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('row').filter({ hasText: code }).getByRole('link', { name: /^SR-/ }).click();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Product price (₹)').fill('4000');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();

  await customer.goto('/account/quotations/');
  await customer.getByRole('link', { name: /^Q-/ }).first().click(); // newest first
  await expect(customer.getByText('Personal shopping fee')).toBeVisible();
  const before = (await customer.getByTestId('quotation-total').textContent())!;
  await customer.getByRole('button', { name: 'Approve & Pay' }).click();
  const offer = customer.getByTestId('offer-code');
  await offer.getByLabel('Discount code').fill(code);
  await offer.getByRole('button', { name: 'Apply' }).click();
  await expect(offer.getByTestId('offer-applied')).toContainText(`Offer ${code} applied`);
  await customer.getByLabel(/I accept the/).check();
  await customer.getByRole('button', { name: 'Confirm approval' }).click();
  await customer.waitForURL(/\/account\/payments\//);

  await customer.goBack();
  await expect(customer.getByTestId('quotation-discount')).toContainText(`Offer ${code}`);
  await expect(customer.getByTestId('quotation-discount')).toContainText('500.00');
  await expect(customer.getByText('You pay').first()).toBeVisible();
  const after = (await customer.getByTestId('quotation-total').textContent())!;
  const num = (s: string) => Number(/₹([\d,]+(?:\.\d+)?)/.exec(s)![1]!.replace(/,/g, ''));
  expect(num(before) - num(after)).toBeCloseTo(500, 0);
});
