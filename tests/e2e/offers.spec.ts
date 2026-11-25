import { expect, test } from '@playwright/test';

/**
 * Offers and discount codes: an offer manager creates a code in Admin → Offers; a customer applies it to a Shop order
 * and pays the discounted amount. Local seed data only; nothing is charged.
 */
test.describe.configure({ mode: 'serial' });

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

  await customer.getByRole('button', { name: 'Place order' }).click();
  const ack = customer.getByLabel('I have read the shipping warnings above');
  if (await ack.isVisible().catch(() => false)) {
    await ack.check();
    await customer.getByRole('button', { name: 'Place order' }).click();
  }
  await expect(customer.getByText(/Order ORD-\w+ placed/)).toBeVisible();

  await customer.goto('/account/payments/');
  await expect(customer.getByText(/279\.20/).first()).toBeVisible();

  await admin.goto('/admin/offers/');
  await expect(admin.getByRole('row').filter({ hasText: code })).toContainText('1 awaiting payment');
});
