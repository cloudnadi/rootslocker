import { expect, test, type Page } from '@playwright/test';

/** Phase 5: pre-rendered content, page metadata, FAQ, account forms and packages, receipts, mobile account navigation. Local seed data only. */

async function signIn(page: Page) {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Aiko/ }).click();
  await page.waitForURL(/\/account\//);
}

const PUBLIC_PAGES = ['/', '/about/', '/plans-pricing/', '/shipping-calculator/', '/can-i-ship-this/', '/prohibited-items/', '/how-it-works/', '/personal-shopper/', '/personal-shopper/request/', '/india-locker/', '/gift-hampers/', '/festival-boxes/', '/diwali/', '/onam/', '/faq/', '/track/', '/contact/', '/shop/', '/shop/cart/', '/shop/item/', '/login/', '/register/', '/forgot-password/', '/legal/terms/', '/legal/privacy/', '/legal/shipping-policy/', '/legal/refund-policy/', '/legal/cancellation-policy/', '/legal/restricted-products/', '/legal/customs-duties/', '/legal/personal-shopping-terms/', '/legal/locker-terms/', '/legal/data-processing/', '/pricing/', '/international-shipping/'];

test.describe('content is in the first HTML (no JavaScript needed)', () => {
  for (const slug of ['terms', 'privacy', 'shipping-policy', 'refund-policy', 'customs-duties', 'restricted-products']) {
    test(`/legal/${slug}/ has its text before any script runs`, async ({ request }) => {
      const html = await (await request.get(`/legal/${slug}/`)).text();
      expect(html).toContain('Last updated');
      expect(html).not.toMatch(/Loading…<\/|aria-label="Loading"/);
      expect(html.length).toBeGreaterThan(8000);
    });
  }
  test('/login/ has its form in the first HTML, with no loading screen', async ({ request }) => {
    const html = await (await request.get('/login/')).text();
    expect(html).toContain('type="password"');
    expect(html).not.toMatch(/Loading…<\/|aria-label="Loading"/);
  });
  test('/account/ draws its frame at once and sends signed-out visitors to /login/ without waiting for the app', async ({ page }) => {
    const started = Date.now();
    await page.goto('/account/', { waitUntil: 'commit' });
    await page.waitForFunction(() => location.pathname.startsWith('/login'), undefined, { timeout: 5000 });
    expect(Date.now() - started).toBeLessThan(2000);
    await expect(page.getByLabel('Password').first()).toBeVisible();
  });
  test('the FAQ questions and answers are in the HTML', async ({ request }) => {
    const html = await (await request.get('/faq/')).text();
    expect(html).toContain('Which countries do you ship to?');
    expect(html).toContain('Getting started');
    expect(html).toContain('Account &amp; support');
  });
  test('a legal page is readable with JavaScript off', async ({ browser }) => {
    const ctx = await browser.newContext({ javaScriptEnabled: false });
    const page = await ctx.newPage();
    await page.goto('/legal/terms/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Last updated')).toBeVisible();
    await ctx.close();
  });
  test('an administrator’s edit still shows without a rebuild (the page refreshes from the API)', async ({ page }) => {
    await page.route('**/public/content/terms', (route) => route.fulfill({ json: { title: 'Terms', body: '## Brand new clause\n\nEdited by an administrator.', updatedAt: '2026-11-05T00:00:00Z' } }));
    await page.goto('/legal/terms/');
    await expect(page.getByText('Edited by an administrator.')).toBeVisible();
  });
});

test.describe('every public page has a title, description and canonical link', () => {
  for (const path of PUBLIC_PAGES) {
    test(path, async ({ request }) => {
      const html = await (await request.get(path)).text();
      const title = /<title[^>]*>([^<]+)<\/title>/.exec(html)?.[1];
      const description = /<meta name="description" content="([^"]+)"/.exec(html)?.[1];
      const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1];
      expect(title, 'title').toBeTruthy();
      expect(title!.length, 'title length').toBeGreaterThan(5);
      expect(description, 'meta description').toBeTruthy();
      expect(description!.length, 'description length').toBeGreaterThan(30);
      expect(canonical, 'canonical').toMatch(/^https?:\/\/.+\/$/);
    });
  }
  test('titles are unique across the real pages', async ({ request }) => {
    const titles = new Map<string, string>();
    for (const path of PUBLIC_PAGES.filter((p) => !['/pricing/', '/international-shipping/', '/shop/item/', '/shop/cart/'].includes(p))) {
      const html = await (await request.get(path)).text();
      const title = /<title[^>]*>([^<]+)<\/title>/.exec(html)![1]!;
      expect(titles.get(title), `${path} repeats the title of ${titles.get(title)}`).toBeUndefined();
      titles.set(title, path);
    }
  });
});

test.describe('FAQ', () => {
  test('groups, search, and deep links', async ({ page }) => {
    await page.goto('/faq/');
    for (const g of ['Getting started', 'Prices & fees', 'Shipping & delivery', 'Customs & duties', 'Restricted items', 'Gifts', 'Account & support']) {
      await expect(page.getByRole('heading', { level: 2, name: g, exact: true })).toBeVisible();
    }
    const total = await page.locator('details').count();
    expect(total).toBeGreaterThan(25);

    const search = page.getByRole('searchbox', { name: 'Search the questions' });
    await search.fill('customs');
    await expect(page.getByTestId('faq-status')).toContainText('questions match “customs”');
    const shown = await page.locator('details').count();
    expect(shown).toBeLessThan(total);
    expect(shown).toBeGreaterThan(0);
    await expect(page.locator('details').first()).toHaveAttribute('open', '');
    await search.fill('zzzzzz');
    await expect(page.getByTestId('faq-status')).toContainText('No question matches');
    await expect(page.locator('details')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(page.locator('details')).toHaveCount(total);
    await expect(search).toBeFocused();
  });

  test('a link to a question opens it', async ({ page }) => {
    await page.goto('/faq/#can-you-ship-food');
    const q = page.locator('#can-you-ship-food');
    await expect(q).toHaveAttribute('open', '');
    await expect(q).toBeInViewport();
    // The "Link to this question" link points at the same fragment.
    await expect(q.getByRole('link', { name: /Link to this question/ })).toHaveAttribute('href', '#can-you-ship-food');
  });

  test('following a link while on the page also opens the question', async ({ page }) => {
    await page.goto('/faq/');
    await page.waitForLoadState('networkidle'); // let the page hydrate first: Next resets the address while it does
    await page.evaluate(() => { window.location.hash = '#how-is-shipping-calculated'; });
    await expect(page.locator('#how-is-shipping-calculated')).toHaveAttribute('open', '');
  });
});

test.describe('account forms show our messages, linked to the field', () => {
  test('expected package: inline errors with aria-describedby, first field focused, cleared as you type', async ({ page }) => {
    await signIn(page);
    await page.goto('/account/packages/new/');
    await page.getByRole('button', { name: 'Register package' }).click();
    const seller = page.getByLabel('Seller');
    await expect(seller).toBeFocused();
    await expect(seller).toHaveAttribute('aria-invalid', 'true');
    const describedBy = await seller.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText('This field is required.');
    await expect(page.getByLabel('Product description')).toHaveAttribute('aria-invalid', 'true');
    await seller.fill('Amazon India');
    await expect(seller).not.toHaveAttribute('aria-invalid', 'true');
  });

  test('support form and profile form use the same pattern', async ({ page }) => {
    await signIn(page);
    await page.goto('/account/support/new/');
    await page.getByRole('main').getByRole('button', { name: /Submit|Send/ }).first().click();
    const invalid = page.locator('main [aria-invalid="true"]');
    await expect(invalid.first()).toBeFocused();
    const id = await invalid.first().getAttribute('aria-describedby');
    await expect(page.locator(`[id="${id}"]`)).toContainText('required');
  });
});

test.describe('register expected packages', () => {
  const pdf = { name: 'invoice.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') };

  test('courier list, invoice upload, and several packages in one submission', async ({ page }) => {
    await signIn(page);
    await page.goto('/account/packages/new/');
    const forms = page.getByTestId('package-form');
    await expect(forms).toHaveCount(1);
    const courier = forms.first().getByLabel('Courier');
    await expect(courier.locator('option')).toHaveText(['Choose the courier, if you know it', 'Delhivery', 'Blue Dart', 'DTDC', 'Ecom Express', 'India Post', 'Amazon', 'Flipkart/Ekart', 'Other']);

    await forms.nth(0).getByLabel('Seller').fill('Myntra');
    await forms.nth(0).getByLabel('Courier').selectOption('Delhivery');
    await forms.nth(0).getByLabel('Product description').fill('Block-print cotton kurta');
    await forms.nth(0).locator('input[type=file]').setInputFiles(pdf);
    await expect(forms.nth(0).getByTestId('invoice-attached')).toContainText('invoice.pdf');

    await page.getByRole('button', { name: '+ Add another package' }).click();
    await expect(forms).toHaveCount(2);
    await expect(forms.nth(1).locator('legend span').first()).toHaveText('Package 2');
    await forms.nth(1).getByLabel('Seller').fill('Flipkart');
    await forms.nth(1).getByLabel('Courier').selectOption('Flipkart/Ekart');
    await forms.nth(1).getByLabel('Product description').fill('Stainless steel tiffin');

    await page.getByRole('button', { name: 'Register 2 packages' }).click();
    await expect(page.getByText('We registered 2 packages')).toBeVisible();

    await page.goto('/account/locker/');
    await expect(page.getByText('Block-print cotton kurta')).toBeVisible();
    await expect(page.getByText('Stainless steel tiffin')).toBeVisible();
    await page.getByRole('link', { name: 'Block-print cotton kurta' }).click();
    await expect(page.getByText('Delhivery')).toBeVisible();
    await expect(page.getByRole('button', { name: 'View invoice' })).toBeVisible();
  });

  test('a package can be removed again, and an unsuitable invoice is refused with a message', async ({ page }) => {
    await signIn(page);
    await page.goto('/account/packages/new/');
    await page.getByRole('button', { name: '+ Add another package' }).click();
    await expect(page.getByTestId('package-form')).toHaveCount(2);
    await page.getByRole('button', { name: 'Remove package 2' }).click();
    await expect(page.getByTestId('package-form')).toHaveCount(1);
    const form = page.getByTestId('package-form').first();
    await form.locator('input[type=file]').setInputFiles({ name: 'photo.webp', mimeType: 'image/webp', buffer: Buffer.from('x') });
    await expect(form.getByText('Use a PDF, JPG or PNG file.')).toBeVisible();
    await form.locator('input[type=file]').setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
    await expect(form.getByText('The file is larger than 10 MB.')).toBeVisible();
    await expect(form.getByTestId('invoice-attached')).toHaveCount(0);
  });
});

test.describe('registration', () => {
  test.use({ locale: 'en-GB' });
  test('the country comes from the browser language and the password checklist updates as you type', async ({ page }) => {
    await page.goto('/register/');
    await expect(page.getByLabel('Country')).toHaveValue('GB');
    const list = page.getByTestId('password-checklist');
    await expect(list).toContainText('0 of 5 password requirements met');
    const pw = page.getByLabel('Password', { exact: true });
    await pw.fill('abcdefghijkl');
    await expect(list).toContainText('2 of 5');
    await expect(list.locator('li[data-met="true"]')).toHaveCount(2);
    await expect(page.getByTestId('password-strength')).toHaveText('Weak');
    await pw.fill('Abcdefghij1!');
    await expect(list).toContainText('5 of 5');
    await expect(page.getByTestId('password-strength')).toHaveText('Good');
    await pw.fill('Abcdefghijklmnop1!');
    await expect(page.getByTestId('password-strength')).toHaveText('Strong');
  });
});

test.describe('payment receipts', () => {
  test('the button shows for paid payments only and downloads a PDF', async ({ page }) => {
    await signIn(page);
    const row = (id: string, paymentId: string, status: string) => ({ id, paymentId, userId: 'u', orderId: `o-${id}`, amount: { amount: 28450, currency: 'JPY' }, status, provider: 'RAZORPAY', refundedAmount: 0, createdAt: '2026-11-05T10:00:00Z', updatedAt: '2026-11-05T10:00:00Z', version: 1, order: { id: `o-${id}`, orderNumber: `ORD-${id}`, transactionType: 'PERSONAL_SHOPPER', status: 'PAID' } });
    await page.route('**/me/payments', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { items: [row('1', 'PAY-PAID1', 'PAID'), row('2', 'PAY-PEND2', 'PENDING'), row('3', 'PAY-FAIL3', 'FAILED')] } }) : route.continue()));
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer\n<< >>\n%%EOF\n');
    await page.route('**/me/payments/1/receipt', (route) => route.fulfill({ json: { filename: 'RootsLocker-receipt-PAY-PAID1.pdf', contentType: 'application/pdf', contentBase64: pdf.toString('base64') } }));
    await page.goto('/account/payments/');
    await expect(page.getByRole('button', { name: 'Download receipt (PDF)' })).toHaveCount(1);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download receipt (PDF)' }).click()]);
    expect(download.suggestedFilename()).toBe('RootsLocker-receipt-PAY-PAID1.pdf');
    const path = await download.path();
    expect((await import('node:fs')).readFileSync(path!, 'latin1').startsWith('%PDF-1.4')).toBe(true);
  });
});

test.describe('storage warning', () => {
  test('a badge appears on items whose free storage ends within 7 days', async ({ page }) => {
    await signIn(page);
    const day = 86_400_000;
    await page.route('**/me/locker/items', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      const when = [3 * day, 1 * day, -2 * day, 20 * day];
      // Earlier tests may have shipped Aiko's items, so build four "ready" items from the first one: 3 days, 1 day, ended, and 20 days left.
      const template = body.items[0];
      body.items = when.map((ms, n) => ({ ...template, id: `ready-${n}`, productName: `Sample item ${n + 1}`, status: 'STORED', storageDeadline: new Date(Date.now() + ms).toISOString(), display: { ...template.display, entity: 'lockerItem', status: 'STORED', group: 'ready', shipment: undefined }, restrictions: { ...template.restrictions, canProceed: true, warningKeys: [] }, customerActionRequired: undefined }));
      await route.fulfill({ json: body });
    });
    await page.goto('/account/locker/');
    const badges = page.getByTestId('storage-warning');
    await expect(badges.first()).toBeVisible();
    const levels = await badges.evaluateAll((els) => els.map((e) => e.getAttribute('data-level')));
    expect(levels).toEqual(['soon', 'urgent', 'ended']); // the item with 20 days left has no badge
    await expect(page.getByText(/Free storage ends in \d days|Free storage ends tomorrow|Free storage ends today|Free storage has ended/).first()).toBeVisible();
  });
});

test.describe('mobile account navigation (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('bottom navigation replaces the tab bar; More opens the other sections', async ({ page }) => {
    await signIn(page);
    await page.goto('/account/');
    const nav = page.getByRole('navigation', { name: 'Account sections' });
    await expect(nav).toBeVisible();
    for (const [name, href] of [['Home', '/account/'], ['Locker', '/account/locker/'], ['Shipments', '/account/shipments/'], ['Requests', '/account/shopping-requests/']]) {
      await expect(nav.getByRole('link', { name })).toHaveAttribute('href', href!);
    }
    await expect(page.getByRole('navigation', { name: 'Account', exact: true })).toHaveCount(0); // no sideways-scrolling tab bar
    const more = nav.getByRole('button', { name: 'More' });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    const panel = page.getByRole('list', { name: 'More account sections' });
    for (const n of ['Shopping List', 'Quotations', 'Gifts', 'Payments', 'Notifications', 'Support', 'Help', 'Profile & Addresses']) await expect(panel.getByRole('link', { name: n })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await panel.getByRole('link', { name: 'Payments' }).click();
    await expect(page).toHaveURL(/\/account\/payments\/$/);
    await expect(page.getByRole('navigation', { name: 'Account sections' }).getByRole('button', { name: 'More' })).toBeVisible();
  });

  const SECTIONS = ['/account/', '/account/locker/', '/account/shopping-list/', '/account/shopping-requests/', '/account/quotations/', '/account/shipments/', '/account/gifts/', '/account/payments/', '/account/notifications/', '/account/support/', '/account/help/', '/account/profile/', '/account/packages/new/'];
  for (const path of SECTIONS) {
    test(`${path} fits the screen with no sideways scrolling`, async ({ page }) => {
      await signIn(page);
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(1);
      await expect(page.getByRole('navigation', { name: 'Account sections' })).toBeVisible();
    });
  }

  test('tables become cards: every row shows its Status and What happens next', async ({ page }) => {
    await signIn(page);
    // Make sure there is at least one shipment: the seed has none, so mock the list.
    await page.route('**/me/shipments', (route) => route.fulfill({ json: { items: [{ id: 's1', shipmentNumber: 'SHP-1001', status: 'QUOTATION_READY', destinationAddress: { city: 'Tokyo', country: 'JP' }, totalWeightGrams: 2100, createdAt: '2026-11-01T00:00:00Z', nextAction: { key: 'next.shipment.approveQuote', customerMustAct: true } }] } }));
    await page.goto('/account/shipments/');
    const row = page.getByRole('row').filter({ hasText: 'SHP-1001' });
    await expect(row).toBeVisible();
    await expect(row.getByText('Status', { exact: true })).toBeVisible();
    await expect(row.getByText('What happens next', { exact: true })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Status' })).toBeHidden(); // the header row is replaced by the labels
    const box = await row.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(390);
  });
});

test.describe('desktop account navigation is unchanged', () => {
  test('the side menu shows and the bottom bar does not', async ({ page }) => {
    await signIn(page);
    await expect(page.getByTestId('account-bottom-nav')).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Account', exact: true }).getByRole('link', { name: 'My Locker' })).toBeVisible();
  });
});
