import { expect, test } from '@playwright/test';

test.describe('public website', () => {
  test('homepage presents the proposition, services and CTAs', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Your Personal Shopper & Shipping Partner in India' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start Shopping' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Create My Locker' })).toBeVisible();
    for (const s of ['Personal Shopper', 'India Locker', 'Consolidated Shipping', 'Curated Collections']) {
      await expect(page.getByRole('heading', { level: 3, name: s, exact: true })).toBeVisible();
    }
    await page.getByLabel('Ship to').selectOption('GB');
    await expect(page.getByRole('img', { name: /United Kingdom/ })).toBeVisible();
  });

  test('pricing is loaded from configuration', async ({ page }) => {
    await page.goto('/pricing/');
    await expect(page.getByText('Personal shopping fee')).toBeVisible();
    await expect(page.getByText(/% of product value/)).toBeVisible();
  });

  test('legal pages are served from the CMS', async ({ page }) => {
    await page.goto('/legal/terms/');
    await expect(page.getByRole('heading', { level: 1, name: 'Terms & Conditions' })).toBeVisible();
    await expect(page.getByText(/placeholder/i).first()).toBeVisible();
  });

  test('shop lists products and shows restriction warnings', async ({ page }) => {
    await page.goto('/shop/');
    await page.getByRole('link', { name: /Diwali Sweets Box/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: /Diwali Sweets Box/ })).toBeVisible();
    await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: 'Shipping restrictions' })).toBeVisible();
  });

  test('contact form creates a ticket', async ({ page }) => {
    await page.goto('/contact/');
    await page.getByLabel('Your name').fill('E2E Visitor');
    await page.getByLabel('Email').fill('visitor@example.com');
    await page.getByLabel('Subject').fill('Question');
    await page.getByLabel('Message').fill('Can you ship to Osaka?');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText(/Your reference is T-/)).toBeVisible();
  });

  test('robots and sitemap exist', async ({ request }) => {
    expect((await request.get('/robots.txt')).ok()).toBe(true);
    const sitemap = await request.get('/sitemap.xml');
    expect(await sitemap.text()).toContain('/personal-shopper/');
  });
});
