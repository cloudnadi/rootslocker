import { expect, test } from '@playwright/test';

/**
 * BUG-017: every rejected reference image says what is wrong with that file, in the page, instead of nothing or
 * "Some fields are invalid".
 */
test('reference images: each rejected file gets a clear message; a real image is attached', async ({ page }) => {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Rahul/ }).click();
  await page.waitForURL(/\/account\//);
  await page.goto('/account/shopping-requests/new/');
  const file = page.locator('input[type=file]').first();
  let presigns = 0;
  page.on('request', (r) => { if (r.url().includes('/me/uploads/reference-image')) presigns++; });

  // An SVG chosen with "All files": refused in the page, before anything is sent.
  await file.setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(page.getByText('logo.svg: use a JPEG, PNG, WebP or PDF file.')).toBeVisible();
  await expect(page.getByText('Some fields are invalid')).toHaveCount(0);
  expect(presigns).toBe(0);

  // Too large and empty files name the problem too.
  await file.setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  await expect(page.getByText('big.pdf: the file is larger than 10 MB.')).toBeVisible();
  await file.setInputFiles({ name: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0) });
  await expect(page.getByText('empty.png: the file is empty.')).toBeVisible();
  expect(presigns).toBe(0);

  // A program renamed .jpg passes the type check in the browser; the server looks at the bytes and says so.
  await file.setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]) });
  await expect(page.getByText(/This file is not a valid JPEG, PNG, WebP or PDF/)).toBeVisible();

  // A real PNG is attached.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await file.setInputFiles({ name: 'saree.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByText(/This file is not a valid/)).toHaveCount(0);
  await expect(page.getByText('✓ 1')).toBeVisible();
});
