import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/** Phase 6: GST invoices, courier master data, the new logo and favicon. Local seed data only (sample GSTIN, test-mode Razorpay stand-in). */

const FAKE_CHECKOUT = `
window.Razorpay = function (options) {
  this.options = options;
  this.on = function () {};
  this.open = async function () {
    const paymentId = 'pay_E2E' + Date.now();
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('e2e_key_secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(options.order_id + '|' + paymentId));
    const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
    options.handler({ razorpay_order_id: options.order_id, razorpay_payment_id: paymentId, razorpay_signature: hex });
  };
};`;

async function adminLogin(page: Page) {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Super Admin/ }).click();
  await expect(page.getByRole('navigation', { name: 'Admin' }).first()).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test.describe('logo and favicon', () => {
  test('the page links the new icon, /favicon.ico exists, and the header shows the logo', async ({ page, request }) => {
    await page.goto('/');
    await expect(page.locator('link[rel="icon"][href="/icon.svg"]')).toHaveAttribute('type', 'image/svg+xml');
    await expect(page.locator('link[rel="icon"][href="/favicon.ico"]')).toHaveCount(1);
    const ico = await request.get('/favicon.ico');
    expect(ico.status()).toBe(200);
    const bytes = await ico.body();
    expect([...bytes.subarray(0, 4)]).toEqual([0, 0, 1, 0]); // an ICO file
    const svg = await (await request.get('/icon.svg')).text();
    expect(svg).toContain('#EE7300'); // the orange dot
    expect(svg).toContain('#1A245A'); // the navy mark
    const header = page.getByRole('banner');
    await expect(header.getByRole('link', { name: 'RootsLocker home' })).toBeVisible();
    await expect(header.locator('svg').first()).toBeVisible();
    for (const f of ['/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/og-image.png', '/logo-mark.svg', '/brand/rootslocker-logo.svg']) expect((await request.get(f)).status(), f).toBe(200);
  });
  test('the header and footer logos use the new navy and orange artwork (no leftover gold key)', async ({ page }) => {
    await page.goto('/');
    for (const region of [page.getByRole('banner'), page.getByRole('contentinfo')]) {
      const svg = await region.locator('svg').first().innerHTML();
      expect(svg).toContain('#EE7300');
      expect(svg).not.toContain('#E5B866');
      expect(svg).not.toContain('#C99A3E');
    }
    await expect(page.getByRole('banner').getByText('RootsLocker')).toBeAttached(); // the logo's accessible name
  });
});

test.describe('courier master data', () => {
  test('an admin adds, orders and switches off couriers, and customers see exactly the enabled list', async ({ browser }) => {
    const admin = await (await browser.newContext()).newPage();
    await adminLogin(admin);
    await admin.getByRole('navigation', { name: 'Admin' }).first().getByRole('link', { name: 'Couriers' }).click();
    await expect(admin.getByRole('heading', { level: 1, name: 'Couriers' })).toBeVisible();
    const list = admin.getByTestId('courier-list');
    // A retry after a failed attempt finds that attempt's changes still saved: put the list back first.
    await expect(list.getByRole('listitem').first()).toBeVisible();
    const leftover = list.getByRole('listitem').filter({ has: admin.locator('input[value="SPEED_COURIERS"]') });
    const dtdc = list.getByRole('listitem').filter({ has: admin.locator('input[value="DTDC"]') }).getByLabel('Offered to customers');
    if ((await leftover.count()) || !(await dtdc.isChecked())) {
      if (await leftover.count()) await leftover.getByRole('button', { name: /^Remove/ }).click();
      await dtdc.check();
      await admin.getByRole('button', { name: 'Save' }).click();
      await expect(admin.getByText('Couriers saved.')).toBeVisible();
      await admin.reload();
    }
    await expect(list.getByRole('listitem')).toHaveCount(8);

    await admin.getByRole('button', { name: '+ Add courier' }).click();
    const added = list.getByRole('listitem').last();
    await added.getByLabel('Name shown to customers').fill('Speed Couriers');
    await expect(added.getByLabel('Code')).toHaveValue('SPEED_COURIERS');
    await added.getByLabel('Tracking page (optional)').fill('https://track.example.com/{{tracking}}');
    await admin.getByRole('button', { name: 'Move Speed Couriers up' }).click();
    // switch DTDC off
    await list.getByRole('listitem').filter({ has: admin.locator('input[value="DTDC"]') }).getByLabel('Offered to customers').uncheck();
    await admin.getByRole('button', { name: 'Save' }).click();
    await expect(admin.getByText('Couriers saved.')).toBeVisible();

    const customer = await (await browser.newContext()).newPage();
    await customer.goto('/dev-login/?realm=customer');
    await customer.getByRole('button', { name: /Aiko/ }).click();
    await customer.waitForURL(/\/account\//);
    await customer.goto('/account/packages/new/');
    const options = customer.getByLabel('Courier').locator('option');
    await expect(options.filter({ hasText: 'Speed Couriers' })).toHaveCount(1, { timeout: 30_000 });
    await expect(options.filter({ hasText: 'DTDC' })).toHaveCount(0, { timeout: 30_000 });
    await expect(options.filter({ hasText: 'Delhivery' })).toHaveCount(1, { timeout: 30_000 });

    // a package with the new courier, then its tracking link on the item page
    await customer.getByLabel('Seller').fill('Local shop');
    await customer.getByLabel('Courier').selectOption('SPEED_COURIERS');
    await customer.getByLabel('Tracking number').fill('AB 123');
    await customer.getByLabel('Product description').fill('Courier master data test parcel');
    await customer.getByRole('button', { name: 'Register package' }).click();
    await expect(customer.getByText('We will let you know when it arrives.')).toBeVisible();
    await customer.goto('/account/locker/');
    await customer.getByRole('link', { name: 'Courier master data test parcel' }).click();
    await expect(customer.getByText('Speed Couriers').first()).toBeVisible();
    await expect(customer.getByRole('link', { name: 'Track on Speed Couriers' })).toHaveAttribute('href', 'https://track.example.com/AB%20123');

    // put the list back: DTDC on, test courier removed
    await admin.reload();
    const again = admin.getByTestId('courier-list');
    await again.getByRole('listitem').filter({ has: admin.locator('input[value="DTDC"]') }).getByLabel('Offered to customers').check();
    await again.getByRole('listitem').filter({ has: admin.locator('input[value="SPEED_COURIERS"]') }).getByRole('button', { name: /^Remove/ }).click();
    await admin.getByRole('button', { name: 'Save' }).click();
    await expect(admin.getByText('Couriers saved.')).toBeVisible();
  });

  test('the editor refuses duplicate names and a tracking link without {{tracking}}', async ({ page }) => {
    await adminLogin(page);
    await page.goto('/admin/couriers/');
    await page.getByRole('button', { name: '+ Add courier' }).click();
    const added = page.getByTestId('courier-list').getByRole('listitem').last();
    await added.getByLabel('Name shown to customers').fill('Delhivery');
    await added.getByLabel('Code').fill('DELHIVERY2');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/Courier names must be unique/)).toBeVisible();
    await added.getByLabel('Name shown to customers').fill('Another');
    await added.getByLabel('Code').fill('ANOTHER');
    await added.getByLabel('Tracking page (optional)').fill('https://track.example.com/no-placeholder');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/\{\{tracking\}\}/).first()).toBeVisible();
  });
});

test.describe('GST settings and invoices', () => {
  test('the GST card validates the GSTIN', async ({ page }) => {
    await adminLogin(page);
    await page.goto('/admin/config/');
    await expect(page.getByRole('heading', { name: 'GST invoices' })).toBeVisible();
    await expect(page.getByLabel('GSTIN')).toHaveValue('32AAAAA0000A1ZB'); // the local sample
    await page.getByLabel('GSTIN').fill('32AAAAA0000A1ZC'); // wrong check digit
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/Not a valid GSTIN/)).toBeVisible();
  });

  test('a paid order gets a GST invoice the customer can download, and staff can find it', async ({ browser }) => {
    const customer = await (await browser.newContext({ locale: 'en-AE' })).newPage();
    await customer.route('https://checkout.razorpay.com/v1/checkout.js', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_CHECKOUT }));
    await customer.goto('/dev-login/?realm=customer');
    await customer.getByRole('button', { name: /Rahul Nair/ }).click();
    await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();
    // Rahul is shared sample data: other specs may already have paid orders (and invoices) for him.
    const invoiceBtn = customer.getByRole('button', { name: 'Download GST invoice (PDF)' });
    await customer.goto('/account/payments/');
    await expect(customer.getByRole('heading', { level: 1 })).toBeVisible();
    await customer.waitForLoadState('networkidle'); // the list has loaded: count what is already there
    const before = await invoiceBtn.count();
    await customer.goto('/gift-hampers/');
    await customer.getByRole('listitem').filter({ hasText: 'Shubh Deepavali Gift Hamper' }).getByRole('link', { name: 'Send as a gift' }).click();
    // Wait for the gift form: the hamper page has its own recipient fields, which a quick fill would type into.
    await customer.getByRole('heading', { name: 'Send a gift hamper' }).waitFor();
    await customer.getByLabel('Recipient name').fill('Achan');
    await customer.getByLabel('Recipient phone').fill('+91 98470 11111');
    await customer.getByLabel('Address line 1').fill('7 Beach Road');
    await customer.getByLabel('City').fill('Kochi');
    await customer.getByLabel('State').fill('Kerala');
    await customer.getByLabel('PIN code').fill('682001');
    await customer.getByLabel('Occasion').selectOption('DIWALI');
    await customer.getByRole('button', { name: /Place order for/ }).click();
    await expect(customer.getByText(/Gift order GF-\w+ placed/)).toBeVisible();
    await customer.goto('/account/payments/');
    const payNow = customer.getByRole('button', { name: /^Pay now · / });
    await expect(payNow.first()).toBeVisible();
    await expect(invoiceBtn).toHaveCount(before); // nothing new to download until it is paid
    // The payment we pay and the invoice we check are the same row (Rahul may have other payments).
    const rowId = (await customer.locator('li', { has: payNow }).first().getAttribute('id'))!;
    const ours = customer.locator(`[id="${rowId}"]`).getByRole('button', { name: 'Download GST invoice (PDF)' });
    await customer.locator(`[id="${rowId}"]`).getByRole('button', { name: /^Pay now · / }).click();
    await expect(customer.getByText('Payment received. Thank you!')).toBeVisible();
    await customer.reload();
    await expect(invoiceBtn).toHaveCount(before + 1);
    await expect(ours).toBeEnabled();
    const [download] = await Promise.all([customer.waitForEvent('download'), ours.click()]);
    // A hamper delivered in Kerala: goods supplied in Kerala, domestic (D) series, CGST + SGST.
    expect(download.suggestedFilename()).toMatch(/^RootsLocker-invoice-RL-\d{2}-\d{2}-D-\d{5}\.pdf$/);
    const pdf = readFileSync((await download.path())!, 'latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    for (const needle of ['TAX INVOICE', 'GSTIN: 32AAAAA0000A1ZB', 'Place of supply', '32-Kerala', 'CGST + SGST', 'SAMPLE invoice from local test data.']) expect(pdf, needle).toContain(needle);

    const admin = await (await browser.newContext()).newPage();
    await adminLogin(admin);
    await admin.getByRole('navigation', { name: 'Admin' }).first().getByRole('link', { name: 'GST Invoices' }).click();
    await expect(admin.getByRole('heading', { level: 1, name: 'GST Invoices' })).toBeVisible();
    const row = admin.getByRole('row').filter({ hasText: /RL\/\d{2}-\d{2}\/[DE]\/\d{5}/ }).first();
    await expect(row).toContainText('Rahul');
    const [adminDownload] = await Promise.all([admin.waitForEvent('download'), row.getByRole('button', { name: /^Download RL/ }).click()]);
    expect(adminDownload.suggestedFilename()).toMatch(/^RootsLocker-invoice-RL-/);
  });

  test('while the invoice is pending, its button is disabled with the reason and when to expect it', async ({ browser }) => {
    const customer = await (await browser.newContext()).newPage();
    await customer.route('**/me/payments', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      body.items = body.items.map((p: { status: string }) => (['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(p.status) ? { ...p, invoice: { status: 'PENDING', reason: 'GST_NOT_CONFIGURED' } } : p));
      await route.fulfill({ response: res, json: body });
    });
    await customer.goto('/dev-login/?realm=customer');
    await customer.getByRole('button', { name: /Rahul Nair/ }).click();
    await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();
    await customer.goto('/account/payments/');
    const invoiceBtn = customer.getByRole('button', { name: 'Download GST invoice (PDF)' }).first();
    await expect(invoiceBtn).toBeVisible(); // the paid payment from the previous test
    await expect(invoiceBtn).toBeDisabled();
    await expect(customer.getByText(/we are finishing our GST registration set-up/).first()).toBeVisible();
    await expect(customer.getByText(/usually within 1 day/).first()).toBeVisible();
    await expect(invoiceBtn).toHaveAttribute('aria-describedby', /invoice-why-/);
  });
});
