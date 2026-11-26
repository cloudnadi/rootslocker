import { expect, test, type Page } from '@playwright/test';

/** A visitor fills the Personal Shopper request without an account, then creates one while sending it. Local seed data only. */

const PNG = { name: 'saree.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') };
const PAGE = '/personal-shopper/request/';
const DRAFT_KEY = 'rl.guestRequest.v1';

async function fillItem(page: Page, n: number, v: { name: string; url?: string; qty?: string; budget?: string; store?: string }) {
  await page.getByLabel('Product name').nth(n).fill(v.name);
  if (v.url) await page.getByLabel('Product link').nth(n).fill(v.url);
  if (v.qty) await page.getByLabel('Quantity').nth(n).fill(v.qty);
  if (v.budget) await page.getByLabel('Maximum budget (INR)').nth(n).fill(v.budget);
  if (v.store) await page.getByLabel('Preferred store').nth(n).fill(v.store);
}

async function fillTwoItems(page: Page) {
  await page.goto(PAGE);
  await fillItem(page, 0, { name: 'Kanjivaram silk saree', url: 'https://shop.example.com/saree', qty: '2', budget: '12000', store: 'Nalli' });
  await page.getByRole('button', { name: '+ Add another item' }).click();
  await fillItem(page, 1, { name: 'Filter coffee powder', qty: '3' });
  await page.locator('input[type=file]').first().setInputFiles(PNG);
  await expect(page.getByTestId('draft-images')).toContainText('saree.png');
  await page.getByLabel('Anything else we should know?').fill('A gift for my mother');
}

test.describe.configure({ mode: 'serial' });

test.describe('the draft is kept on this device', () => {
  test('text and photos survive a reload and a visit to another page', async ({ page }) => {
    await fillTwoItems(page);
    await expect(page.getByTestId('draft-status')).toContainText('Draft saved on this device');
    // saved within a moment
    await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)).toContain('Kanjivaram silk saree');

    await page.reload();
    await expect(page.getByTestId('draft-status')).toContainText('We kept your draft from your last visit.');
    await expect(page.getByLabel('Product name').nth(0)).toHaveValue('Kanjivaram silk saree');
    await expect(page.getByLabel('Product link').nth(0)).toHaveValue('https://shop.example.com/saree');
    await expect(page.getByLabel('Quantity').nth(0)).toHaveValue('2');
    await expect(page.getByLabel('Maximum budget (INR)').nth(0)).toHaveValue('12000');
    await expect(page.getByLabel('Product name').nth(1)).toHaveValue('Filter coffee powder');
    await expect(page.getByLabel('Anything else we should know?')).toHaveValue('A gift for my mother');
    await expect(page.getByTestId('draft-images')).toContainText('saree.png');

    await page.goto('/plans-pricing/');
    await page.goto(PAGE);
    await expect(page.getByLabel('Product name').nth(1)).toHaveValue('Filter coffee powder');
  });

  test('a photo can be removed, and "Start again" clears everything', async ({ page }) => {
    await fillTwoItems(page);
    await page.getByRole('button', { name: 'Remove saree.png' }).click();
    await expect(page.getByTestId('draft-images')).toHaveCount(0);
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Start again' }).click();
    await expect(page.getByLabel('Product name')).toHaveCount(1);
    await expect(page.getByLabel('Product name')).toHaveValue('');
    await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)).toBeNull();
  });

  test('an untouched form saves nothing', async ({ page }) => {
    await page.goto(PAGE);
    await page.waitForTimeout(600);
    expect(await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)).toBeNull();
  });
});

test.describe('the form', () => {
  test('shows our own errors under the fields and does not ask for an account until the items are valid', async ({ page }) => {
    await page.goto(PAGE);
    await page.getByRole('button', { name: /Continue: create your account/ }).click();
    const name = page.getByLabel('Product name');
    await expect(name).toBeFocused();
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    const describedBy = await name.getAttribute('aria-describedby');
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText('Tell us what you want us to buy.');
    await name.fill('Brass lamp');
    await expect(name).not.toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('Product link').fill('not a link');
    await page.getByLabel('Quantity').fill('0');
    await page.getByRole('button', { name: /Continue: create your account/ }).click();
    await expect(page.getByText('Enter a web address starting with https://')).toBeVisible();
    await expect(page.getByText('Enter a whole number from 1 to 100.')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Create your free account/ })).toHaveCount(0);
  });

  test('refuses an unsuitable photo with a message', async ({ page }) => {
    await page.goto(PAGE);
    await page.locator('input[type=file]').first().setInputFiles({ name: 'clip.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
    await expect(page.getByRole('alert').filter({ hasText: 'clip.gif: use a JPEG, PNG, WebP or PDF file.' })).toBeVisible();
    await page.locator('input[type=file]').first().setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
    await expect(page.getByRole('alert').filter({ hasText: 'big.pdf: the file is larger than 10 MB.' })).toBeVisible();
    await expect(page.getByTestId('draft-images')).toHaveCount(0);
  });
});

test.describe('creating the account and the request', () => {
  const email = `guest.${Date.now()}@example.com`;

  test('one step for name, email, country and password; verify; the request is attached to the new account', async ({ page }) => {
    await fillTwoItems(page);
    await page.getByRole('button', { name: /Continue: create your account/ }).click();
    await expect(page.getByRole('heading', { name: 'Create your free account to send this request' })).toBeVisible();
    await expect(page.getByTestId('request-summary')).toContainText('2 items in your request');
    await expect(page.getByTestId('request-summary')).toContainText('Kanjivaram silk saree');

    // Mistakes are shown under the fields
    await page.getByRole('button', { name: 'Create account and continue' }).click();
    await expect(page.getByLabel('Full name')).toBeFocused();
    await expect(page.getByLabel('Full name')).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('Full name').fill('Guest Shopper');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Country you live in').selectOption('JP');
    await page.getByLabel('Password', { exact: true }).fill('short');
    await expect(page.getByTestId('password-checklist')).toContainText('of 5 password requirements met');
    await page.getByLabel('Confirm password').fill('different');
    await page.getByRole('button', { name: 'Create account and continue' }).click();
    await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('Password', { exact: true }).fill('Abcdefghij1!');
    await page.getByLabel('Confirm password').fill('Abcdefghij1!');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Create account and continue' }).click();

    await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
    await expect(page.getByText(`If ${email} can be used for a new account, we have sent a 6-digit code to it.`)).toBeVisible();
    // still kept on this device
    expect(await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)).toContain('Kanjivaram silk saree');
    expect(await page.evaluate(() => localStorage.getItem('rl.guestRequest.pending.v1'))).not.toMatch(/Abcdefghij1/);

    await page.getByLabel('Verification code').fill('123456'); // the local sign-in stand-in accepts this code
    await page.getByRole('button', { name: 'Verify and send request' }).click();
    await page.waitForURL(/\/account\/shopping-requests\/view\/\?id=.+&created=1/);
    await expect(page.getByText('Kanjivaram silk saree')).toBeVisible();
    await expect(page.getByText('Filter coffee powder')).toBeVisible();
    await expect(page.locator('main a[target="_blank"] img')).toHaveCount(1); // the photo was uploaded and attached to the first item

    // the draft is gone, and the request is in the new account
    expect(await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('rl.guestRequest.pending.v1'))).toBeNull();
    await page.goto('/account/shopping-requests/');
    await expect(page.getByRole('row').filter({ hasText: 'Submitted' }).first()).toBeVisible();
    await page.goto(PAGE);
    await expect(page.getByLabel('Product name')).toHaveValue(''); // a fresh form
  });

  test('BUG-014: an email that already has an account gets the same code step as a new one, never "already exists"', async ({ page }) => {
    // Every test has its own browser, so put the account in this browser's local sign-in store first.
    const taken = 'taken.account@example.com';
    await page.goto('/login/');
    await page.evaluate((e) => localStorage.setItem('rl.localdev.users', JSON.stringify({ [e]: { email: e, password: 'Abcdefghij1!', fullName: 'Taken', country: 'JP', currency: 'JPY', confirmed: true } })), taken);
    await page.goto(PAGE);
    await fillItem(page, 0, { name: 'Pickle assortment' });
    await page.getByRole('button', { name: /Continue: create your account/ }).click();
    await page.getByLabel('Full name').fill('Guest Again');
    await page.getByLabel('Email', { exact: true }).fill(taken);
    await page.getByLabel('Country you live in').selectOption('JP');
    await page.getByLabel('Password', { exact: true }).fill('Abcdefghij1!');
    await page.getByLabel('Confirm password').fill('Abcdefghij1!');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Create account and continue' }).click();
    await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
    await expect(page.getByText(`If ${taken} can be used for a new account, we have sent a 6-digit code to it.`)).toBeVisible();
    await expect(page.getByText(/already exists|already an account/i)).toHaveCount(0);
    await expect(page.getByTestId('verify-have-account').getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login/?next=%2Fpersonal-shopper%2Frequest%2F');
    await expect(page.getByTestId('verify-have-account').getByRole('link', { name: 'Reset your password' })).toHaveAttribute('href', '/forgot-password/');
  });
});

test.describe('leaving before verifying', () => {
  test('coming back asks for the code and the password, then sends the request', async ({ page }) => {
    const email2 = `guest.later.${Date.now()}@example.com`;
    await page.goto(PAGE);
    await fillItem(page, 0, { name: 'Banana chips (2 kg)', qty: '2' });
    await page.getByRole('button', { name: /Continue: create your account/ }).click();
    await page.getByLabel('Full name').fill('Later Guest');
    await page.getByLabel('Email', { exact: true }).fill(email2);
    await page.getByLabel('Country you live in').selectOption('GB');
    await page.getByLabel('Password', { exact: true }).fill('Abcdefghij1!');
    await page.getByLabel('Confirm password').fill('Abcdefghij1!');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Create account and continue' }).click();
    await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();

    await page.reload(); // the password was only in memory
    await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
    await expect(page.getByText(`If ${email2} can be used for a new account, we have sent a 6-digit code to it.`)).toBeVisible();
    await page.getByLabel('Verification code').fill('123456');
    await page.getByLabel('Enter your password to finish').fill('Abcdefghij1!');
    await page.getByRole('button', { name: 'Verify and send request' }).click();
    await page.waitForURL(/\/account\/shopping-requests\/view\/\?id=.+&created=1/);
    await expect(page.getByText('Banana chips (2 kg)')).toBeVisible();
  });

  test('"Use a different email" goes back to the account step', async ({ page }) => {
    await page.goto(PAGE);
    await fillItem(page, 0, { name: 'Papad' });
    await page.getByRole('button', { name: /Continue: create your account/ }).click();
    await page.getByLabel('Full name').fill('Switch Guest');
    await page.getByLabel('Email', { exact: true }).fill(`guest.switch.${Date.now()}@example.com`);
    await page.getByLabel('Country you live in').selectOption('US');
    await page.getByLabel('Password', { exact: true }).fill('Abcdefghij1!');
    await page.getByLabel('Confirm password').fill('Abcdefghij1!');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Create account and continue' }).click();
    await page.getByRole('button', { name: 'Use a different email' }).click();
    await expect(page.getByRole('heading', { name: 'Create your free account to send this request' })).toBeVisible();
  });
});

test.describe('someone who is already signed in', () => {
  test('sends straight away, with no account step', async ({ page }) => {
    await page.goto('/dev-login/?realm=customer');
    await page.getByRole('button', { name: /Aiko/ }).click();
    await page.waitForURL(/\/account\//);
    await page.goto(PAGE);
    await fillItem(page, 0, { name: 'Wooden toy set' });
    await expect(page.getByRole('button', { name: 'Send request' })).toBeVisible();
    await page.getByRole('button', { name: 'Send request' }).click();
    await page.waitForURL(/\/account\/shopping-requests\/view\/\?id=.+&created=1/);
    await expect(page.getByText('Wooden toy set')).toBeVisible();
  });
});

test.describe('entry points', () => {
  test('the Personal Shopper page sends visitors here, and says no account is needed', async ({ page }) => {
    await page.goto('/personal-shopper/');
    await expect(page.getByText('Start without an account. You create a free one when you send the request.')).toBeVisible();
    await page.getByRole('link', { name: 'Request a purchase' }).first().click();
    await expect(page).toHaveURL(/\/personal-shopper\/request\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Tell us what to buy in India' })).toBeVisible();
  });
});
