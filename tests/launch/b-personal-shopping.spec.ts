import { expect, test } from '@playwright/test';
import { registerAccount, shot } from './helpers';

const PNG = { name: 'saree-reference.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') };

/**
 * B. Personal shopping: home service card → Personal Shopper page → request form with 2 items, links, quantities and an
 * image → submitted → appears in Shopping Requests.
 */
test('B. a customer asks the Personal Shopper for two items with links, quantities and an image', async ({ page }, info) => {
  await registerAccount(page, info, { tag: 'shopper', country: 'JP', name: 'Mika Shopper' });

  // Home → the Personal Shopping service card
  await page.goto('/');
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Personal Shopping', exact: true }) });
  await expect(card).toBeVisible();
  await card.getByRole('link', { name: /Get started/ }).click();
  await expect(page).toHaveURL(/\/personal-shopper\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('We buy it in India');
  await expect(page.getByTestId('shopper-fee')).toContainText('7% of the product value, minimum ₹299');

  // The request form
  await page.getByRole('link', { name: 'Request a purchase' }).first().click();
  await expect(page).toHaveURL(/\/personal-shopper\/request\/$/);
  await expect(page.getByRole('button', { name: 'Send request' })).toBeVisible(); // signed in: no account step
  await page.getByLabel('Product name').nth(0).fill('Kanjivaram silk saree (mustard)');
  await page.getByLabel('Product link').nth(0).fill('https://shop.example.com/kanjivaram-saree');
  await page.getByLabel('Quantity').nth(0).fill('2');
  await page.getByLabel('Maximum budget (INR)').nth(0).fill('12000');
  await page.locator('input[type=file]').nth(0).setInputFiles(PNG);
  await expect(page.getByTestId('draft-images')).toContainText('saree-reference.png');
  await page.getByRole('button', { name: '+ Add another item' }).click();
  await page.getByLabel('Product name').nth(1).fill('Filter coffee powder, 1 kg');
  await page.getByLabel('Product link').nth(1).fill('https://shop.example.com/filter-coffee');
  await page.getByLabel('Quantity').nth(1).fill('3');
  await page.getByRole('button', { name: 'Send request' }).click();

  // Submitted: the request page, then the list
  await page.waitForURL(/\/account\/shopping-requests\/view\/\?id=.+&created=1/);
  await expect(page.getByText('Kanjivaram silk saree (mustard)')).toBeVisible();
  await expect(page.getByText('Filter coffee powder, 1 kg')).toBeVisible();
  await expect(page.locator('main a[target="_blank"] img')).toHaveCount(1); // the image arrived with the first item
  const reference = (await page.getByRole('heading', { level: 1 }).innerText()).match(/SR-\w+/)![0];
  await page.goto('/account/shopping-requests/');
  const row = page.getByRole('row').filter({ hasText: reference });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Submitted');
  await expect(row).toContainText('2'); // two items
  await shot(page, info, 'B-personal-shopping');
});
