import { expect, test } from '@playwright/test';

test('a super admin invites a team member, changes their name and roles and disables them', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Super Admin/ }).click();
  await page.getByRole('navigation', { name: 'Admin' }).first().getByRole('link', { name: 'Staff', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Staff' })).toBeVisible();

  const email = `new.agent.${Date.now()}@example.com`;
  await page.getByLabel('Full name').fill('New Agent');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel(/^Shopping Agent/).first().check();
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation sent to ${email}.`)).toBeVisible();

  const row = page.getByRole('row').filter({ hasText: email });
  await expect(row.getByText('Invitation sent')).toBeVisible();
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Full name').last().fill('New Agent Renamed');
  await page.getByLabel(/^Support/).last().check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(`Saved for ${email}.`, { exact: false })).toBeVisible();
  await expect(row.getByText('Support')).toBeVisible();
  await expect(row.getByText('New Agent Renamed')).toBeVisible();

  await row.getByRole('button', { name: 'Disable' }).click();
  await expect(row.getByText('Disabled')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Enable' })).toBeVisible();
});

test('a super admin cannot disable their own account from the staff page', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Super Admin/ }).click();
  await page.goto('/admin/staff/');
  const self = page.getByRole('row').filter({ hasText: 'super@rootslocker.local' });
  await expect(self.getByText('You')).toBeVisible();
  await expect(self.getByRole('button', { name: 'Disable' })).toHaveCount(0);
});

test('a staff member changes their own name on My profile', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Support/ }).click();
  await page.getByRole('link', { name: 'support@rootslocker.local' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'My profile' })).toBeVisible();
  await page.getByLabel('Full name').fill('Sara Support');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Your name has been saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Full name')).toHaveValue('Sara Support');
});
