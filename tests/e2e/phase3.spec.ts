import { expect, test, type Page } from '@playwright/test';

/** Phase 3: the public header knows who is signed in; every form shows styled inline errors. */

async function signIn(page: Page) {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Aiko/ }).click();
  await page.waitForURL(/\/account\//);
}

/** The header's actions: the desktop group, or the mobile menu panel on phones. */
async function actions(page: Page, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole('button', { name: 'Menu' }).click();
    return page.locator('#mobile-nav [data-session]');
  }
  return page.getByTestId('header-actions');
}

test.describe('public header and the signed-in customer', () => {
  test('signed out: Sign in and Get my free India address', async ({ page, isMobile }) => {
    await page.goto('/');
    const a = await actions(page, isMobile);
    await expect(a).toHaveAttribute('data-session', 'out');
    await expect(a.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(a.getByRole('link', { name: 'Get my free India address' })).toBeVisible();
    await expect(a.getByRole('link', { name: /^My account/ })).toHaveCount(0);
  });

  test('signed in: My account (with locker ID) and Sign out replace them, and Sign out works', async ({ page, isMobile }) => {
    await signIn(page);
    await page.goto('/');
    let a = await actions(page, isMobile);
    await expect(a).toHaveAttribute('data-session', 'in');
    await expect(a.getByRole('link', { name: /^My account · ROOTS-\d{6}$/ })).toHaveAttribute('href', '/account/');
    await expect(a.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
    await expect(a.getByRole('link', { name: 'Get my free India address' })).toHaveCount(0);

    // Still signed in on another public page (the header is a client-side check, not a one-off).
    await page.goto('/plans-pricing/');
    a = await actions(page, isMobile);
    await expect(a).toHaveAttribute('data-session', 'in');

    await a.getByRole('button', { name: 'Sign out' }).click();
    await expect(a).toHaveAttribute('data-session', 'out');
    await expect(a.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await page.reload();
    a = await actions(page, isMobile);
    await expect(a).toHaveAttribute('data-session', 'out');
  });
});

test.describe('inline form errors', () => {
  test('an account form shows our message under the field, focuses it, and clears it when you type', async ({ page }) => {
    await signIn(page);
    await page.goto('/account/packages/new/');
    await page.getByRole('main').getByRole('button', { name: 'Register package' }).click();
    const seller = page.getByLabel('Seller');
    await expect(page.getByText('This field is required.').first()).toBeVisible();
    await expect(seller).toBeFocused();
    await expect(seller).toHaveAttribute('aria-invalid', 'true');
    await expect(seller).toHaveAccessibleDescription('This field is required.');
    await seller.fill('Amazon India');
    await expect(seller).not.toHaveAttribute('aria-invalid', 'true');
  });

  test('the public Contact form uses the same inline errors', async ({ page }) => {
    await page.goto('/contact/');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByLabel('Your name')).toBeFocused();
    await expect(page.getByText('This field is required.').first()).toBeVisible();
    await page.getByLabel('Email').fill('not-an-email');
    await page.getByLabel('Your name').fill('Test');
    await page.getByLabel('Subject').fill('Hello');
    await page.getByLabel('Message').fill('Hi there');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText('Enter a valid email address.')).toBeVisible();
  });

  test('the sign-in form too', async ({ page }) => {
    await page.goto('/login/');
    await page.getByRole('button', { name: /^Sign in$/ }).click();
    await expect(page.getByText('This field is required.').first()).toBeVisible();
  });
});
