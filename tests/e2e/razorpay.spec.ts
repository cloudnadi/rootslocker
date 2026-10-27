import { expect, test } from '@playwright/test';

/**
 * Razorpay checkout, end to end. Razorpay's checkout.js is replaced by a stand-in that "pays"
 * immediately and signs the result the way Razorpay does (HMAC-SHA256 of "order_id|payment_id"
 * with the test key secret). The backend verifies that signature for real.
 */
const FAKE_CHECKOUT = `
window.Razorpay = function (options) {
  this.options = options;
  this.on = function () {};
  this.open = async function () {
    window.__razorpayOptions = options;
    const paymentId = 'pay_E2E' + Date.now();
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('e2e_key_secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(options.order_id + '|' + paymentId));
    const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
    options.handler({ razorpay_order_id: options.order_id, razorpay_payment_id: paymentId, razorpay_signature: hex });
  };
};`;

test('customer pays for a gift hamper with Razorpay and the order moves on', async ({ browser }) => {
  const customer = await (await browser.newContext({ locale: 'en-AE' })).newPage();
  await customer.route('https://checkout.razorpay.com/v1/checkout.js', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_CHECKOUT }));
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul Nair/ }).click();
  await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();

  await customer.goto('/gift-hampers/');
  await customer.getByRole('listitem').filter({ hasText: 'Shubh Deepavali Gift Hamper' }).getByRole('link', { name: 'Send as a gift' }).click();
  await customer.getByLabel('Recipient name').fill('Achan');
  await customer.getByLabel('Recipient phone').fill('+91 98470 11111');
  await customer.getByLabel('Address line 1').fill('7 Beach Road');
  await customer.getByLabel('City').fill('Kochi');
  await customer.getByLabel('State').fill('Kerala');
  await customer.getByLabel('PIN code').fill('682001');
  await customer.getByLabel('Occasion').selectOption('DIWALI');
  await customer.getByRole('button', { name: /Place order for/ }).click();
  await expect(customer.getByText(/Gift order GF-\w+ placed/)).toBeVisible();

  await customer.goto('/account/payments/');
  // Rahul pays in GBP, which the E2E setup charges through Razorpay (international payments enabled).
  const pay = customer.getByRole('button', { name: /^Pay now · £\d+\.\d{2}/ }).first();
  await expect(pay).toBeVisible();
  await expect(customer.getByText(/never reach ROOTSLOCKER/).first()).toBeVisible();
  await pay.click();
  await expect(customer.getByText('Payment received. Thank you!')).toBeVisible();

  const opts = await customer.evaluate(() => (window as unknown as { __razorpayOptions: Record<string, unknown> }).__razorpayOptions);
  expect(opts).toMatchObject({ key: 'rzp_test_e2e', currency: 'GBP', name: 'ROOTSLOCKER' });
  expect(Number(opts.amount)).toBeGreaterThan(0);
  expect(String(opts.order_id)).toMatch(/^order_E2E/);

  await customer.goto('/account/gifts/');
  await customer.getByRole('link', { name: /^GF-/ }).first().click();
  await expect(customer.getByText('Complete payment so we can prepare your hamper.')).toHaveCount(0);
});
