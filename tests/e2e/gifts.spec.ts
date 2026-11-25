import { expect, test } from '@playwright/test';

/** Gift hamper delivered within India: browse → personalise → order → pay → dispatch → delivered. */
test.describe.configure({ mode: 'serial' });

test('customer sends a Diwali hamper to India; operations delivers it', async ({ browser }) => {
  const customer = await (await browser.newContext({ locale: 'en-AE' })).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul Nair/ }).click();
  await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();

  await customer.goto('/gift-hampers/');
  await expect(customer.getByRole('heading', { level: 1, name: /Gift Hampers/ })).toBeVisible();
  await expect(customer.getByRole('img', { name: /gift box tied with a gold ribbon/ })).toBeVisible();
  const card = customer.getByRole('listitem').filter({ hasText: 'Shubh Deepavali Gift Hamper' });
  await expect(card.getByText('Kaju Katli (100 g)')).toBeVisible();
  await card.getByRole('link', { name: 'Send as a gift' }).click();

  await expect(customer.getByRole('heading', { name: 'Send a gift hamper' })).toBeVisible();
  await expect(customer.getByTestId('gift-total')).toHaveText(/2,149\.00/); // ₹1,999 + ₹150 delivery
  await customer.getByLabel('Recipient name').fill('Amma');
  await customer.getByLabel('Recipient phone').fill('+91 98470 00000');
  await customer.getByLabel('Address line 1').fill('12 Temple Road');
  await customer.getByLabel('City').fill('Kochi');
  await customer.getByLabel('State').fill('Kerala');
  await customer.getByLabel('PIN code').fill('682001');
  await customer.getByLabel('Occasion').selectOption('DIWALI');
  await customer.getByLabel('Message on the greeting card').fill('Happy Diwali, Amma! With love from Dubai.');
  await expect(customer.getByRole('figure', { name: 'Gift card preview' })).toContainText('With love from Dubai');
  await customer.getByRole('button', { name: /Place order for/ }).click();
  await expect(customer.getByText(/Gift order GF-\w+ placed/)).toBeVisible();
  await expect(customer.getByText('Complete payment so we can prepare your hamper.')).toBeVisible();

  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  await admin.goto('/admin/payments/');
  await admin.getByRole('button', { name: 'Record' }).first().click();
  await admin.getByRole('button', { name: 'Confirm' }).click();
  await expect(admin.getByText('Recorded and audited.')).toBeVisible();

  await admin.goto('/admin/gifts/');
  await admin.getByRole('link', { name: /^GF-/ }).first().click();
  await expect(admin.getByText(/Packing list/)).toBeVisible();
  await expect(admin.getByText('☐ Kaju Katli')).toBeVisible();
  for (const status of ['PREPARING', 'PACKED']) {
    await admin.getByLabel('Move to').selectOption(status);
    await admin.getByRole('button', { name: 'Update', exact: true }).click();
    await expect(admin.getByText('Gift order updated.')).toBeVisible();
  }
  await admin.getByLabel('Move to').selectOption('DISPATCHED');
  await admin.getByLabel('Carrier').fill('BLUEDART');
  await admin.getByLabel('Tracking number').fill('BD998877');
  await admin.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(admin.getByText('Gift order updated.')).toBeVisible();
  await admin.getByLabel('Move to').selectOption('DELIVERED');
  await admin.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(admin.getByText('Gift order updated.')).toBeVisible();

  await customer.goto('/account/gifts/');
  await customer.getByRole('link', { name: /^GF-/ }).first().click();
  await expect(customer.getByText('Delivered — we hope they loved it!')).toBeVisible();
  await expect(customer.getByText(/BD998877/)).toBeVisible();
});

test('a "Send as a gift" link opens the right hamper by slug, and an outdated hamper id still opens a working form', async ({ browser }) => {
  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul Nair/ }).click();
  await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();

  await customer.goto('/account/gifts/new/?product=onam-sadya-hamper');
  await expect(customer.getByLabel('Gift hamper').locator('option:checked')).toHaveText(/Onam Celebration Hamper/);
  await expect(customer.getByTestId('gift-total')).toBeVisible();

  // A pre-rendered page can carry the id of an older copy of the catalogue: the form falls back to a live hamper.
  await customer.goto('/account/gifts/new/?product=01AAAAAAAAAAAAAAAAAAAAAAAA');
  await expect(customer.getByRole('heading', { name: 'Send a gift hamper' })).toBeVisible();
  await expect(customer.getByTestId('gift-total')).toBeVisible();
  await expect(customer.getByText('This gift hamper is not available')).toHaveCount(0);
});
