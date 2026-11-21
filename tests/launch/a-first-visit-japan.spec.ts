import { expect, test } from '@playwright/test';
import { completeOnboarding, fillRegistration, mailCatcher, openMenuIfMobile, readLockerId, shot, uniqueEmail, verifyEmail } from './helpers';

/**
 * A. First-time visitor from Japan: home → understand the services → register a NEW test account → verify email
 * (local verification code; the mail catcher shows what the platform sends) → see the locker address → copy it.
 */
test.use({ locale: 'ja-JP', timezoneId: 'Asia/Tokyo', permissions: ['clipboard-read', 'clipboard-write'] });

test('A. a first-time visitor from Japan understands the services, registers and copies their locker address', async ({ page, request }, info) => {
  const email = uniqueEmail('japan', info);
  const fullName = 'Aiko Tester';

  // Home: what RootsLocker does
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Shop from India');
  await expect(page.getByRole('heading', { name: 'Our services' })).toBeVisible();
  for (const card of ['Personal Shopping', 'Parcel Forwarding', 'Parcel Consolidation', 'Local Sourcing & Concierge', 'Festival Hampers & Gifting']) {
    await expect(page.getByRole('heading', { name: card, exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible();
  await page.getByRole('link', { name: 'Japan' }).first().scrollIntoViewIfNeeded(); // the destinations section names Japan

  // From the header: the primary sign-up call to action
  await openMenuIfMobile(page);
  await page.getByRole('link', { name: 'Get my free India address' }).first().click();
  await expect(page).toHaveURL(/\/register\/$/);

  // The country comes from the browser language (ja-JP → Japan) and nothing else is assumed
  await expect(page.getByLabel('Country you live in')).toHaveValue('JP');
  await expect(page.getByLabel('Preferred currency')).toHaveValue('JPY');
  await fillRegistration(page, { email, fullName, country: 'JP' });
  await verifyEmail(page);
  await completeOnboarding(page, { fullName, country: 'JP' });

  // The platform e-mailed the locker details (the mail catcher is the local stand-in for SES)
  const lockerId = await readLockerId(page);
  const mail = (await mailCatcher(request)).find((m) => m.to === email && m.subject.includes(lockerId));
  expect(mail, `an e-mail about ${lockerId} for ${email}`).toBeTruthy();
  expect(mail!.subject).toBe(`Your India locker ${lockerId} is active`);

  // The locker address and the copy button
  await expect(page.getByRole('heading', { name: 'My Locker' }).first()).toBeVisible();
  const address = page.getByText(lockerId).locator('visible=true').first();
  await expect(address).toBeVisible();
  await expect(page.getByText(/Put your locker ID/i).or(page.getByText(/locker ID/i)).first()).toBeVisible();
  await page.getByRole('button', { name: 'Copy address' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain(lockerId);
  expect(clip).toContain(fullName);
  await page.getByRole('button', { name: 'Copy locker ID' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(lockerId);
  await shot(page, info, 'A-first-visit');
});
