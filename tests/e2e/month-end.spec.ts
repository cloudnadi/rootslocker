import { expect, test, type Page } from '@playwright/test';

/**
 * Month-end close end to end: Finance closes a finished month, the ledger pages then mark its entries as locked and
 * refuse new ones, and only a Super Admin can reopen it. Uses a month three back so no other spec writes into it,
 * and reopens it at the end so the shared local data is left open again.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ist = new Date(Date.now() + 5.5 * 3_600_000);
const target = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth() - 3, 1));
const monthName = `${MONTHS[target.getUTCMonth()]} ${target.getUTCFullYear()}`;
const dayInMonth = `${target.toISOString().slice(0, 7)}-15`;

async function signIn(page: Page, who: RegExp) {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: who }).click();
  await expect(page).toHaveURL(/\/admin\//);
}

test('Finance closes a month, the ledgers lock it, and only a Super Admin can reopen it', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  const description = `Month-end e2e ${Date.now()}`;

  // An expense dated in the month, recorded while it is still open
  await signIn(page, /^Finance/);
  await page.goto('/admin/expenses/');
  const form = page.getByTestId('expense-form');
  await form.getByLabel('Amount (₹)').fill('12.50');
  await form.getByLabel('Date spent').fill(dayInMonth);
  await form.getByLabel('What was it for?').fill(description);
  await expect(form.getByText(`${monthName} is closed`)).toHaveCount(0);
  await form.getByRole('button', { name: 'Save expense' }).click();
  const row = page.getByRole('row').filter({ hasText: description });
  await expect(row.getByRole('button', { name: 'Remove' })).toBeVisible();

  // Close it on the Month-end page
  await page.getByRole('navigation', { name: 'Admin' }).first().getByRole('link', { name: 'Month-end close', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Month-end close' })).toBeVisible();
  const monthRow = page.getByRole('row').filter({ hasText: monthName });
  await expect(monthRow.getByText('Open', { exact: true })).toBeVisible();
  await monthRow.getByRole('button', { name: 'Review' }).click();
  const closeButton = page.getByRole('button', { name: `Close ${monthName}` });
  await expect(closeButton).toBeVisible();
  const ack = page.getByLabel('I understand the margin is overstated and want to close anyway');
  if (await ack.isVisible()) await ack.check();
  await closeButton.click();
  await expect(monthRow.getByText('Closed', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/^Closed .* by finance@rootslocker\.local/)).toBeVisible();
  // Finance can close but not reopen
  await expect(page.getByRole('button', { name: `Reopen ${monthName}` })).toHaveCount(0);

  // The ledger now marks the entry as locked, and the form refuses a new one for that month
  await page.goto('/admin/expenses/');
  await expect(row.getByText('Month closed')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await form.getByLabel('Date spent').fill(dayInMonth);
  await expect(form.getByText(`${monthName} is closed`)).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save expense' })).toBeDisabled();

  // A Super Admin reopens it with a reason, which unlocks the entry again
  await signIn(page, /^Super Admin/);
  await page.goto('/admin/month-end/');
  await page.getByRole('row').filter({ hasText: monthName }).getByRole('button', { name: 'View' }).click();
  const reopen = page.getByRole('button', { name: `Reopen ${monthName}` });
  await expect(reopen).toBeDisabled();
  await page.getByLabel('Reason').fill('Correcting an e2e entry');
  await reopen.click();
  await expect(page.getByRole('row').filter({ hasText: monthName }).getByText('Reopened', { exact: true })).toBeVisible();

  await page.goto('/admin/expenses/');
  await expect(row.getByText('Month closed')).toHaveCount(0);
  await row.getByRole('button', { name: 'Remove' }).click();
  await expect(row).toHaveCount(0);
});

test('an auditor sees the month-end page but cannot close a month', async ({ page }) => {
  await signIn(page, /^Auditor/);
  await page.goto('/admin/month-end/');
  await expect(page.getByRole('heading', { level: 1, name: 'Month-end close' })).toBeVisible();
  await page.getByRole('row').filter({ hasText: monthName }).getByRole('button', { name: /Review|View/ }).click();
  await expect(page.getByText('Only Finance and Super Admin can close a month.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Close / })).toHaveCount(0);
});
