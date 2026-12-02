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

/** Signs in as Super Admin and opens Admin → Offers with a new offer form filled with `name`. */
async function newOffer(browser: import('@playwright/test').Browser, name: string) {
  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  await admin.goto('/admin/offers/');
  await admin.getByRole('button', { name: '+ New offer' }).click();
  const editor = admin.getByTestId('offer-editor');
  await editor.getByLabel('Name (for staff)').fill(name);
  return { admin, editor };
}

test('after approving, the customer can change the discount code before paying', async ({ browser }) => {
  const stamp = Date.now().toString(36).slice(-5).toUpperCase();
  const first = `FIRST${stamp}`;
  const second = `SECOND${stamp}`;
  for (const [code, amount] of [[first, '100'], [second, '200']] as const) {
    const { admin, editor } = await newOffer(browser, `Change code ${code}`);
    await editor.getByLabel(/Code customers type/).fill(code);
    await editor.getByLabel('Type', { exact: true }).selectOption('FIXED');
    await editor.getByLabel('Amount off (₹)').fill(amount);
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(admin.getByText('Offer saved.')).toBeVisible();
    await admin.context().close();
  }

  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul/ }).click();
  await customer.waitForURL(/\/account\//);
  await customer.goto('/account/shopping-requests/new/');
  await customer.getByLabel('Product name').fill(`Change code kurta ${stamp}`);
  await customer.getByRole('button', { name: 'Submit request' }).click();
  await expect(customer.getByText(/Request SR-\w+ submitted/)).toBeVisible();

  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('row').filter({ hasText: stamp }).getByRole('link', { name: /^SR-/ }).click();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Product price (₹)').fill('4000');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();

  const approveWith = async (code: string) => {
    await customer.getByRole('button', { name: 'Approve & Pay' }).click();
    const offer = customer.getByTestId('offer-code');
    await offer.getByLabel('Discount code').fill(code);
    await offer.getByRole('button', { name: 'Apply' }).click();
    await expect(offer.getByTestId('offer-applied')).toContainText(`Offer ${code} applied`);
    await customer.getByLabel(/I accept the/).check();
    await customer.getByRole('button', { name: 'Confirm approval' }).click();
    await customer.waitForURL(/\/account\/payments\//);
    await customer.goBack();
  };

  await customer.goto('/account/quotations/');
  await customer.getByRole('link', { name: /^Q-/ }).first().click(); // newest first
  await approveWith(first);
  await expect(customer.getByTestId('quotation-discount')).toContainText(`Offer ${first}`);

  const change = customer.getByTestId('change-offer');
  await change.getByRole('button', { name: 'Change discount code' }).click();
  await expect(change.getByText('Cancel this unpaid order and go back to approval?')).toBeVisible();
  await change.getByTestId('change-offer-confirm').click();
  await expect(customer.getByRole('button', { name: 'Approve & Pay' })).toBeVisible();

  await approveWith(second);
  await expect(customer.getByTestId('quotation-discount')).toContainText(`Offer ${second}`);
  await expect(customer.getByTestId('quotation-discount')).toContainText('200.00');
});

test('an admin generates personal codes; each works once', async ({ browser }) => {
  const prefix = `PC${Date.now().toString(36).slice(-6).toUpperCase()}`;
  const { admin, editor } = await newOffer(browser, `Personal codes ${prefix}`);
  await editor.getByLabel('Percent off').fill('10');
  await editor.getByLabel(/Product price/).check();
  await editor.getByLabel('Shop orders').check();
  await editor.getByLabel(/Personal single-use codes/).check();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByText('Offer saved.')).toBeVisible();

  await admin.getByRole('row').filter({ hasText: `Personal codes ${prefix}` }).getByRole('button', { name: 'Codes' }).click();
  const panel = admin.getByTestId('personal-codes');
  await panel.getByLabel('How many').fill('2');
  await panel.getByLabel('Prefix').fill(prefix);
  await panel.getByRole('button', { name: 'Generate codes' }).click();
  await expect(panel.getByText('2 codes generated.')).toBeVisible();
  await expect(panel.getByTestId('personal-codes-tally')).toHaveText(/2 codes · 2 not used/);
  await panel.getByText('Show codes').click();
  const code = (await panel.locator('code').first().textContent())!;
  expect(code).toMatch(new RegExp(`^${prefix}-[A-Z2-9]{8}$`));

  const shopWith = async (persona: RegExp) => {
    const customer = await (await browser.newContext()).newPage();
    await customer.goto('/dev-login/?realm=customer');
    await customer.getByRole('button', { name: persona }).click();
    await customer.waitForURL(/\/account\//);
    await customer.goto('/shop/kerala-banana-chips/');
    await expect(customer.getByTestId('product-detail')).toHaveAttribute('data-live', 'true');
    await customer.getByRole('button', { name: 'Add to cart' }).click();
    await customer.goto('/shop/cart/');
    const offer = customer.getByTestId('offer-code');
    await offer.getByLabel('Discount code').fill(code.toLowerCase());
    await offer.getByRole('button', { name: 'Apply' }).click();
    return { customer, offer };
  };

  const one = await shopWith(/Aiko/);
  await expect(one.offer.getByTestId('offer-applied')).toContainText(`Offer ${code} applied`);
  await placeOrder(one.customer);
  await expect(one.customer.getByText(/Order ORD-\w+ placed/)).toBeVisible();

  const two = await shopWith(/Rahul/);
  await expect(two.offer.getByText('This code has already been used. Each personal code works once.')).toBeVisible();

  await admin.reload();
  await admin.getByRole('row').filter({ hasText: `Personal codes ${prefix}` }).getByRole('button', { name: 'Codes' }).click();
  await expect(admin.getByTestId('personal-codes-tally')).toHaveText(/1 not used · 1 on unpaid orders/);
});
