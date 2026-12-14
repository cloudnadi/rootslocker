import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Referrals end to end: a customer shares their link; a new customer opens it, signs up, and the code is applied to
 * their account automatically; their first quotation shows the referral discount. Credit and referrals are switched
 * off again afterwards (even if a step fails), so the other specs run with the default settings.
 */

async function adminPage(browser: Browser) {
  const admin = await (await browser.newContext()).newPage();
  await admin.goto('/dev-login/?realm=admin');
  await admin.getByRole('button', { name: /Super Admin/ }).click();
  await expect(admin.getByRole('heading', { name: 'Operations overview' })).toBeVisible();
  return admin;
}

/** Credit and referrals on (with no qualifying minimum, so the sample fee qualifies), or both back to the defaults. */
async function setReferrals(admin: Page, on: boolean) {
  await admin.goto('/admin/rewards/');
  const credit = admin.getByTestId('rewards-settings');
  const creditToggle = credit.getByLabel(/Credit is switched on/);
  if ((await creditToggle.isChecked()) !== on) {
    await creditToggle.setChecked(on);
    await credit.getByRole('button', { name: 'Save settings' }).click();
    await expect(admin.getByText('Settings saved.')).toBeVisible();
  }
  const ref = admin.getByTestId('referral-settings');
  await ref.getByLabel(/Referrals are switched on/).setChecked(on);
  await ref.getByLabel(/Qualifying order/).fill(on ? '0' : '1000');
  await ref.getByRole('button', { name: 'Save referral settings' }).click();
  await expect(admin.getByText('Referral settings saved.')).toBeVisible();
}

test.afterEach(async ({ browser }) => {
  const admin = await adminPage(browser);
  await setReferrals(admin, false);
  await admin.context().close();
});

test('a new customer signs up from a referral link and gets the referral discount on their first quotation', async ({ browser }) => {
  const stamp = Date.now().toString(36);
  const admin = await adminPage(browser);
  await setReferrals(admin, true);

  // Rahul's code, from his Rewards page.
  const rahul = await (await browser.newContext()).newPage();
  await rahul.goto('/dev-login/?realm=customer');
  await rahul.getByRole('button', { name: /Rahul/ }).click();
  await rahul.waitForURL(/\/account\//);
  await rahul.goto('/account/rewards/');
  const code = (await rahul.getByTestId('referral-code').locator('code').textContent())!.trim();
  expect(code).toMatch(/^RAHUL-[A-Z2-9]{3}$/);

  // A friend opens the link and signs up.
  const friend = await (await browser.newContext()).newPage();
  await friend.goto(`/r/?c=${code}`);
  await expect(friend.getByTestId('referral-landing')).toContainText(code);
  await friend.getByRole('link', { name: 'Create my account' }).click();
  await friend.getByLabel('Full name').fill('Meera Referred');
  await friend.getByLabel('Email').fill(`meera.${stamp}@example.com`);
  await friend.getByLabel('Country you live in').selectOption('JP');
  await friend.getByLabel('Phone number').fill('+81 90 5555 0000');
  await friend.getByLabel('Password', { exact: true }).fill('Referral-Test-1!');
  await friend.getByLabel('Confirm password').fill('Referral-Test-1!');
  await friend.getByLabel(/I agree to the Terms/).check();
  await friend.getByRole('button', { name: 'Get my free India address' }).click();
  await friend.getByLabel('Verification code').fill('123456');
  await friend.getByRole('button', { name: 'Verify email' }).click();
  // Billing address first (required, shown on invoices), then the shipping address.
  await expect(friend.getByRole('heading', { name: 'Your billing address' })).toBeVisible();
  await friend.getByLabel('Recipient name').fill('Meera Referred');
  await friend.getByLabel('Postal code').fill('150-0002');
  await friend.getByLabel('Address line 1').fill('2-2-2 Shibuya Billing');
  await friend.getByLabel('City').fill('Shibuya-ku');
  await friend.getByLabel('Prefecture').fill('Tokyo');
  await friend.getByLabel('Phone').fill('+81 90 8765 4321');
  await friend.getByRole('button', { name: 'Save' }).click();
  await expect(friend.getByRole('heading', { name: 'Where should we ship your parcels?' })).toBeVisible();
  await friend.getByLabel('Recipient name').fill('Meera Referred');
  await friend.getByLabel('Postal code').fill('150-0002');
  await friend.getByLabel('Address line 1').fill('2-2-2 Shibuya');
  await friend.getByLabel('City').fill('Shibuya-ku');
  await friend.getByLabel('Prefecture').fill('Tokyo');
  await friend.getByLabel('Phone').fill('+81 90 8765 4321');
  await friend.getByRole('button', { name: 'Save' }).click();
  await friend.getByRole('button', { name: 'Go to my dashboard' }).click();
  await expect(friend.getByRole('heading', { name: /Namaste, Meera/ })).toBeVisible();

  // The remembered code was applied to the new account.
  await friend.goto('/account/rewards/');
  await expect(friend.getByText(`You were referred with code ${code}.`)).toBeVisible();
  await expect(friend.getByTestId('referral-enter')).toHaveCount(0);

  // Their first quotation shows the referral discount automatically.
  await friend.goto('/account/shopping-requests/new/');
  await friend.getByLabel('Product name').fill(`Referral saree ${stamp}`);
  await friend.getByRole('button', { name: 'Submit request' }).click();
  await expect(friend.getByText(/Request SR-\w+ submitted/)).toBeVisible();
  await admin.goto('/admin/shopping-requests/');
  await admin.getByRole('row').filter({ hasText: stamp }).getByRole('link', { name: /^SR-/ }).click();
  await admin.getByLabel('Move to').selectOption('REVIEWING');
  await admin.getByRole('button', { name: 'Update status' }).click();
  await admin.getByLabel('Product price (₹)').fill('4000');
  await admin.getByRole('button', { name: 'Create & send to customer' }).click();
  await expect(admin.getByText('Quotation saved.')).toBeVisible();

  await friend.goto('/account/quotations/');
  await friend.getByRole('link', { name: /^Q-/ }).first().click();
  await friend.getByRole('button', { name: 'Approve & Pay' }).click();
  await expect(friend.getByTestId('offer-applied')).toContainText('Referral welcome applied automatically');

  // Rahul sees one friend waiting for their first order.
  await rahul.reload();
  await expect(rahul.getByTestId('referral-stats')).toContainText(/[1-9]\d* invited/);

  // Staff see the referral.
  await admin.goto('/admin/rewards/');
  await expect(admin.getByRole('row').filter({ hasText: 'Meera Referred' })).toContainText('Signed up, no qualifying order yet');
  for (const p of [rahul, friend, admin]) await p.context().close();
});
