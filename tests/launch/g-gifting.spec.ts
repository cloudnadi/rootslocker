import { expect, test } from '@playwright/test';
import { registerAccount, shot } from './helpers';

/**
 * G. Gifting: home → Gift Hampers → choose a hamper → recipient abroad → submitted (an international gift is quoted for shipping
 * after the eligibility check, so "submitted" is a placed order awaiting its quotation, not a payment).
 */
test('G. a customer sends a hamper to a friend abroad', async ({ page }, info) => {
  await registerAccount(page, info, { tag: 'gift', country: 'JP', name: 'Haru Gifter' });

  await page.goto('/');
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Festival Hampers & Gifting', exact: true }) });
  await card.getByRole('link', { name: /Request a quote/ }).click();
  await expect(page).toHaveURL(/\/gift-hampers\/$/);
  await expect(page.getByRole('heading', { level: 1, name: /Gift Hampers/ })).toBeVisible();

  const hamper = page.getByRole('listitem').filter({ hasText: 'Shubh Deepavali Gift Hamper' });
  await expect(hamper).toBeVisible();
  await hamper.getByRole('link', { name: 'Send as a gift' }).click();
  await expect(page.getByRole('heading', { name: 'Send a gift hamper' })).toBeVisible();

  // Recipient abroad: outside India, quoted after the eligibility check
  await page.getByRole('radio', { name: /Outside India/ }).check();
  await expect(page.getByText('Shipping quoted after eligibility check')).toBeVisible();
  await page.getByLabel('Recipient name').fill('Daisuke Friend');
  await page.getByLabel('Recipient phone').fill('+81 90 1111 2222');
  await page.getByLabel('Country', { exact: true }).selectOption('JP');
  await page.getByLabel('Address line 1').fill('2-4-6 Sample-cho');
  await page.getByLabel('City').fill('Shibuya-ku');
  await page.getByLabel(/^Postal code|^Postcode/).fill('150-0002');
  await page.getByLabel('Occasion').selectOption('DIWALI');
  await page.getByLabel('Message on the greeting card').fill('Happy Diwali from Kerala!');
  const acknowledge = page.getByLabel(/I understand/);
  if (await acknowledge.isVisible()) await acknowledge.check();
  await page.getByRole('button', { name: 'Request a quotation' }).click();

  await expect(page.getByText(/Gift order GF-\w+ placed/)).toBeVisible();
  await page.goto('/account/gifts/');
  const row = page.getByRole('row').filter({ hasText: 'Shubh Deepavali Gift Hamper' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Awaiting quotation');
  await shot(page, info, 'G-gifting');
});
