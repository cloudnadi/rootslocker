import { expect, test } from '@playwright/test';
import { adminNavLink } from './admin-nav';

test('account and admin areas redirect anonymous visitors to login', async ({ page }) => {
  await page.goto('/account/locker/');
  await expect(page).toHaveURL(/\/login\/\?next=/);
  await page.goto('/admin/customers/');
  await expect(page).toHaveURL(/\/admin\/login\//);
});

test('a support agent does not see configuration, catalog or audit navigation', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Support/ }).click();
  const nav = page.getByRole('navigation', { name: 'Admin' }).first();
  await expect(await adminNavLink(page, 'Support')).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Configuration' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Products' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Audit Log' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Staff', exact: true })).toHaveCount(0);
});

test('signing in on the staff login page reaches the admin area instead of bouncing back to login', async ({ page }) => {
  // A local (non-staff) account: the admin area must recognise the new session and then refuse
  // it for lacking a role — rather than treating the person as signed out.
  await page.addInitScript(() => {
    localStorage.setItem('rl.localdev.users', JSON.stringify({
      'not.staff@example.com': { email: 'not.staff@example.com', password: 'Passw0rd!long', fullName: 'Not Staff', country: 'GB', currency: 'GBP', confirmed: true },
    }));
  });
  await page.goto('/admin/login/');
  await page.getByLabel('Email').fill('not.staff@example.com');
  await page.getByLabel('Password').fill('Passw0rd!long');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
  await expect(page.getByText('Administrator role required')).toBeVisible();
});

test('staff can reach the password reset from the staff login page', async ({ page }) => {
  await page.goto('/admin/login/');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page).toHaveURL(/\/admin\/forgot-password\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Reset your password' })).toBeVisible();
  await page.getByLabel('Email').fill('ops@rootslocker.local');
  await page.getByRole('button', { name: 'Send reset code' }).click();
  await expect(page.getByText(/we have emailed it a reset code/)).toBeVisible();
  await expect(page.getByLabel('Verification code')).toBeVisible();
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await expect(page).toHaveURL(/\/admin\/login\/$/);
});

test('a super admin can see the exchange-rate settings and run an update', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Super Admin/ }).click();
  await page.goto('/admin/config/');
  await expect(page.getByRole('heading', { name: 'Exchange rates' })).toBeVisible();
  await expect(page.getByLabel(/Update automatically every day/)).toBeChecked();
  await expect(page.getByLabel('Margin (%)')).toHaveValue('2');
  // The page's behaviour is what is checked here, not the internet: the rate source is stubbed so the test cannot depend on
  // a third-party service being reachable. (The update itself, the margin and the daily-change limit are unit-tested.)
  await page.route('**/admin/config/exchange-rates/refresh', (route) => route.fulfill({ json: { status: 'UNCHANGED', asOf: '2026-12-01', applied: {}, held: {}, missing: [] } }));
  await page.getByRole('button', { name: 'Update rates now' }).click();
  await expect(page.getByText('Source rates dated 2026-12-01.')).toBeVisible();
});

test('BUG-019: the sign-in redirect stays on the site for backslash and tab tricks', async ({ page }) => {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Rahul/ }).click();
  await page.waitForURL(/\/account\//);
  for (const next of ['/\\evil.example/', '/\t/evil.example', '//evil.example', 'https://evil.example/']) {
    await page.goto(`/login/?next=${encodeURIComponent(next)}`);
    await page.waitForURL((u) => u.pathname.startsWith('/account/'));
    expect(page.url()).not.toContain('evil');
  }
  await page.goto(`/login/?next=${encodeURIComponent('/account/payments/')}`);
  await page.waitForURL(/\/account\/payments\//);
});
