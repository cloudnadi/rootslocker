import { expect, test, type Page } from '@playwright/test';

/** Phase 1: every call-to-action leads somewhere useful, and the Contact page reads ?topic=. */

const card = (page: Page, title: string) => page.locator('#services li').filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) });

test.describe('home page service cards and destination tiles', () => {
  test('each service card opens its own page', async ({ page }) => {
    await page.goto('/');
    const expected: [string, string][] = [
      ['Personal Shopping', '/personal-shopper/'],
      ['Parcel Forwarding', '/india-locker/'],
      ['Parcel Consolidation', '/india-locker/#consolidation'],
      ['Local Sourcing & Concierge', '/contact/?topic=sourcing'],
      ['Festival Hampers & Gifting', '/gift-hampers/'],
    ];
    for (const [title, href] of expected) {
      await expect(card(page, title).getByRole('link')).toHaveAttribute('href', href);
    }
  });

  test('consolidation lands on its section; sourcing preselects the topic', async ({ page }) => {
    await page.goto('/');
    await card(page, 'Parcel Consolidation').getByRole('link').click();
    await expect(page).toHaveURL(/\/india-locker\/#consolidation$/);
    await expect(page.locator('#consolidation')).toBeInViewport();
    await expect(page.locator('#consolidation')).toContainText('Combining parcels often lowers the total, but not always. We show you the price before you decide.');
    await page.goto('/');
    await card(page, 'Local Sourcing & Concierge').getByRole('link').click();
    await expect(page).toHaveURL(/\/contact\/\?topic=sourcing$/);
    await expect(page.getByLabel('Topic')).toHaveValue('sourcing');
  });

  test('destination tiles open the calculator with that country preselected', async ({ page }) => {
    const tiles: [string, string][] = [['JP', 'Japan'], ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['AE', 'United Arab Emirates']];
    for (const [code, name] of tiles) {
      await page.goto('/');
      await page.locator('#destinations').getByRole('link', { name: new RegExp(name) }).click();
      await expect(page).toHaveURL(new RegExp(`/shipping-calculator/\\?country=${code}$`));
      await expect(page.getByLabel('Destination country')).toHaveValue(code);
    }
  });

  test('the Europe tile lists the European destinations in the calculator', async ({ page }) => {
    await page.goto('/');
    await page.locator('#destinations').getByRole('link', { name: /Europe/ }).click();
    await expect(page).toHaveURL(/region=eu$/);
    const options = page.getByLabel('Destination country').locator('option');
    await expect(options).toHaveCount(12); // "Choose…" + the 11 European destinations
    await expect(page.getByLabel('Destination country')).toContainText('Germany');
    await expect(page.getByLabel('Destination country')).toBeFocused();
    await expect(page.getByTestId('eu-hint')).toContainText('Choose your EU country');
    await expect(page.getByLabel('Destination country')).not.toContainText('Japan');
  });
});

test.describe('Plans & Pricing', () => {
  test('plan cards have a primary CTA', async ({ page }) => {
    await page.goto('/plans-pricing/');
    await expect(page.locator('#forwarding').getByRole('link', { name: 'Get my free India address' })).toHaveAttribute('href', '/register/');
    await expect(page.locator('#personal-shopper').getByRole('link', { name: 'Start a shopping request' })).toHaveAttribute('href', '/personal-shopper/');
    await expect(page.locator('#concierge').getByRole('link', { name: 'Send a sourcing request' })).toHaveAttribute('href', '/contact/?topic=sourcing');
  });

  test('optional services are real links to the Contact page with their topic', async ({ page }) => {
    await page.goto('/plans-pricing/');
    const expected: [RegExp, string][] = [[/packaging|gift/i, 'packaging'], [/storage/i, 'storage'], [/repacking/i, 'repacking'], [/insurance/i, 'insurance'], [/sourcing/i, 'sourcing']];
    const links = page.getByRole('link', { name: /^Request a quote for / });
    const count = await links.count();
    expect(count).toBeGreaterThanOrEqual(5);
    for (let i = 0; i < count; i++) {
      const name = (await links.nth(i).getAttribute('aria-label'))!;
      const topic = expected.find(([re]) => re.test(name))?.[1];
      expect(topic, name).toBeDefined();
      await expect(links.nth(i)).toHaveAttribute('href', `/contact/?topic=${topic}`);
    }
    await links.first().focus();
    await expect(links.first()).toBeFocused();
  });

  test('the closing CTA has no "View Plans & Pricing" link on this page only', async ({ page }) => {
    await page.goto('/plans-pricing/');
    await expect(page.getByRole('link', { name: 'View Plans & Pricing' })).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'View Plans & Pricing' })).toHaveCount(1);
  });
});

test.describe('Contact page', () => {
  test('topic select lists all topics and defaults to General', async ({ page }) => {
    await page.goto('/contact/');
    await expect(page.getByLabel('Topic')).toHaveValue('general');
    await expect(page.getByLabel('Topic').locator('option')).toHaveText(['General', 'Shipping quote', 'Personal shopping', 'Sourcing', 'Gift hampers', 'Packaging & gift preparation', 'Storage', 'Insurance', 'Repacking', 'Partnership']);
  });

  test('?topic= prefills the select; unknown topics fall back to General', async ({ page }) => {
    const cases: [string, string][] = [['storage', 'storage'], ['repacking', 'repacking'], ['partnership', 'partnership'], ['bogus', 'general']];
    for (const [topic, value] of cases) {
      await page.goto(`/contact/?topic=${topic}`);
      await expect(page.getByLabel('Topic')).toHaveValue(value);
    }
  });

  test('side panel shows WhatsApp, phone, hours and reply time', async ({ page }) => {
    await page.goto('/contact/');
    const panel = page.getByRole('heading', { name: 'Talk to us' }).locator('..');
    await expect(panel.getByRole('link', { name: /Chat on WhatsApp/ })).toHaveAttribute('href', /^https:\/\/wa\.me\/917994972262/);
    await expect(panel.getByRole('link', { name: '+91 79949 72262', exact: true })).toHaveAttribute('href', 'tel:+917994972262');
    await expect(panel).toContainText('Mon–Sat 9:00–18:00 IST');
    await expect(panel).toContainText('Within 1 business day');
  });

  test('the topic is sent with the message', async ({ page }) => {
    await page.goto('/contact/?topic=insurance');
    await page.getByLabel('Your name').fill('Test Person');
    await page.getByLabel('Email').fill('test@example.com');
    await page.getByLabel('Subject').fill('Insurance question');
    await page.getByLabel('Message').fill('How does insurance work?');
    await page.getByLabel(/I agree to the Privacy Policy/).check();
    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes('/public/contact')),
      page.getByRole('button', { name: 'Send message' }).click(),
    ]);
    expect(req.postDataJSON()).toMatchObject({ topic: 'insurance' });
    await expect(page.getByText(/Your reference is/)).toBeVisible();
  });
});

test.describe('footer and shop', () => {
  test('footer has no Shop link, links to Contact us and links the email', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('link', { name: 'Shop', exact: true })).toHaveCount(0);
    await expect(footer.getByRole('link', { name: 'Contact us' })).toHaveAttribute('href', '/contact/');
    await expect(footer).toContainText('support@rootslocker.com');
    await expect(footer.locator('a[href="mailto:support@rootslocker.com"]')).toHaveCount(1);
  });
});

test.describe('click every CTA', () => {
  const pages = ['/', '/plans-pricing/', '/personal-shopper/', '/india-locker/', '/gift-hampers/'];
  for (const path of pages) {
    test(`links on ${path} and in the footer land on a real page`, async ({ page }, info) => {
      test.setTimeout(240_000);
      await page.goto(path, { waitUntil: 'networkidle' });
      const targets = await page.locator('main a[href], footer a[href]').evaluateAll((els) =>
        els.filter((e) => e.getAttribute('target') !== '_blank').map((e) => ({ text: (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim(), href: e.getAttribute('href')! })), // links that open a new tab (the form's privacy link) leave this page alone
      );
      const seen = new Set<string>();
      const rows: string[] = [];
      for (const { text, href } of targets) {
        const key = `${text}|${href}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (/^(mailto:|tel:|https?:)/.test(href)) { rows.push(`${path} | ${text} | ${href} | (external, not clicked)`); continue; }
        await page.goto(path, { waitUntil: 'networkidle' });
        const sameTab = `:is(main, footer) a[href="${href}"]:not([target="_blank"])`;
        const link = page.locator(sameTab).filter({ hasText: text.slice(0, 20) }).first();
        const target = (await link.count()) ? link : page.locator(sameTab).first();
        await target.scrollIntoViewIfNeeded({ timeout: 5000 });
        const before = page.url();
        await target.click({ timeout: 5000 });
        // Next.js navigates on the client: wait for the URL to settle on the target (or stay, for links to the same page).
        const want = new URL(href, before);
        await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; }, { timeout: 8000 }).toMatch(
          href.startsWith('/account/') ? /^\/login\// : new RegExp(`^${(want.pathname + want.search + want.hash).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
        );
        await page.waitForLoadState('networkidle');
        const u = new URL(page.url());
        const landed = u.pathname + u.search + u.hash;
        const status = await page.locator('h1').first().innerText().catch(() => '(no h1)');
        rows.push(`${path} | ${text} | ${href} | ${landed} | ${status.replace(/\s+/g, ' ')}`);
        expect(status, `${href} should not be a 404`).not.toMatch(/404|not found/i);
      }
      console.log(`LINKS ${info.project.name}\n${rows.join('\n')}`);
    });
  }
});

test.describe('hamper request', () => {
  const emptyCatalogue = (page: Page) => page.route('**/public/products?*kind=HAMPER*', (r) => r.fulfill({ json: { items: [] } }));
  const future = () => new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  async function fillRecipient(form: ReturnType<Page['getByTestId']>) {
    await form.getByLabel('Occasion').selectOption('DIWALI');
    await form.getByLabel('Recipient name').fill('Priya Rao');
    await form.getByLabel('Recipient phone').fill('+44 7700 900123');
    await form.getByLabel('Address line 1').fill('10 Test Street');
    await form.getByLabel('City').fill('London');
    await form.getByLabel('State / region').fill('England');
    await form.getByLabel('Postal code').fill('SW1A 1AA');
    await form.getByLabel('Recipient country').selectOption('GB');
    await form.getByLabel('Delivery date').fill(future());
    await form.getByLabel('Card message').fill('Happy Diwali!');
  }

  test('with no hampers, "Our hampers" stays with a friendly note and the request form is below', async ({ page }) => {
    await emptyCatalogue(page);
    await page.goto('/gift-hampers/');
    await expect(page.getByRole('heading', { name: 'Our hampers' })).toBeVisible();
    await expect(page.getByTestId('hampers-coming-soon')).toContainText('Every hamper is made to order. Tell us the occasion, your budget and who it is for, and we will propose one with a quotation within 1 business day.');
    await expect(page.getByRole('heading', { name: 'Request a hamper' })).toBeVisible();
    await expect(page.getByTestId('custom-hamper-form')).not.toContainText('preparing new hampers');
    // Nothing refers to products that do not exist: the steps are the request flow and there is no checkout.
    await expect(page.getByText('Tell us the occasion, your budget and where it is going')).toBeVisible();
    await expect(page.getByText('Choose a hamper', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Price confirmed at checkout')).toHaveCount(0);
    await expect(page.getByRole('img', { name: /Deepavali/ })).toHaveCount(0);
    for (const label of ['Selected hamper', 'Occasion', 'Budget', 'Recipient name', 'Recipient phone', 'Address line 1', 'Address line 2', 'City', 'State / region', 'Postal code', 'Recipient country', 'Delivery date', 'Card message']) {
      await expect(page.getByTestId('custom-hamper-form').getByLabel(label).first()).toBeVisible();
    }
    await expect(page.getByTestId('custom-hamper-form').getByRole('checkbox')).toBeVisible(); // the consent
  });

  test('with no hampers, "Send as a gift" is hidden; with hampers, it is offered', async ({ page }) => {
    await emptyCatalogue(page);
    await page.goto('/gift-hampers/');
    await expect(page.getByTestId('hampers-coming-soon')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Send as a gift' })).toHaveCount(0);

    const withHampers = await page.context().newPage();
    await withHampers.goto('/gift-hampers/');
    await expect(withHampers.getByTestId('product-grid')).toHaveAttribute('data-live', 'true');
    await expect(withHampers.getByRole('link', { name: 'Send as a gift' }).first()).toBeVisible(); // the hero button
  });

  test('an empty form shows field errors and sends nothing; a valid one is sent through the contact handler', async ({ page }) => {
    await emptyCatalogue(page);
    let sent = 0;
    await page.route('**/public/contact', (r) => { sent++; return r.continue(); });
    await page.goto('/gift-hampers/');
    const form = page.getByTestId('custom-hamper-form');
    await form.getByRole('button', { name: 'Send hamper request' }).click();
    await expect(form.getByText('This field is required.').first()).toBeVisible();
    await expect(form.getByLabel('Your name')).toBeFocused();
    expect(sent).toBe(0);

    await form.getByLabel('Your name').fill('Anita Rao');
    await form.getByLabel('Email').fill('anita@example.com');
    await form.getByLabel('Budget').fill('5000');
    await fillRecipient(form);
    await form.getByLabel('Delivery date').fill('2020-01-01');
    await form.getByRole('button', { name: 'Send hamper request' }).click();
    await expect(form.getByText(/or later\./)).toBeVisible(); // too-early date is refused
    await form.getByLabel('Delivery date').fill(future());
    await form.getByRole('button', { name: 'Send hamper request' }).click();
    await expect(form.getByText('This field is required.').first()).toBeVisible(); // the consent is still unticked
    expect(sent).toBe(0);

    await form.getByRole('checkbox').check();
    await form.getByLabel(/^Details/).fill('No nuts please.');
    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes('/public/contact')),
      form.getByRole('button', { name: 'Send hamper request' }).click(),
    ]);
    const body = req.postDataJSON();
    expect(body).toMatchObject({ topic: 'gift-hampers', subject: 'Custom hamper request', email: 'anita@example.com' });
    for (const part of ['Selected hamper: Custom hamper', 'Occasion: Diwali', 'Budget: 5000 INR', 'Priya Rao', '+44 7700 900123', '10 Test Street, London, England, SW1A 1AA, United Kingdom', 'Card message: Happy Diwali!', `Delivery date: ${future()}`, 'No nuts please.']) expect(body.message).toContain(part);
    await expect(page.getByTestId('custom-hamper-sent')).toContainText('Your reference is');
  });

  test('with hampers on sale, cards show "from ₹…" and choosing one fills the form', async ({ page }) => {
    await page.goto('/gift-hampers/');
    await expect(page.getByTestId('product-grid')).toHaveAttribute('data-live', 'true');
    await expect(page.getByTestId('hampers-coming-soon')).toHaveCount(0);
    await expect(page.getByTestId('product-grid').getByText(/^from ₹/).first()).toBeVisible();
    const first = page.getByTestId('choose-hamper').first();
    await first.click();
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    const form = page.getByTestId('custom-hamper-form');
    await expect(form.getByLabel('Selected hamper')).not.toHaveValue(''); // filled from the card
    await expect(form.getByTestId('selected-hamper-summary')).toBeVisible();
    await expect(form.getByLabel('Budget')).toHaveCount(0); // a ready-made hamper has its own price
    await form.getByLabel('Selected hamper').selectOption('');
    await expect(form.getByLabel('Budget')).toBeVisible(); // back to a custom hamper
  });

  test('a slow catalogue shows grey placeholders, not a bare "Loading…"', async ({ page }) => {
    await page.route('**/public/products?*kind=HAMPER*', async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.fulfill({ json: { items: [] } }); });
    await page.goto('/gift-hampers/');
    await expect(page.getByTestId('product-grid-skeleton').or(page.getByTestId('product-grid')).first()).toBeVisible();
    await expect(page.getByTestId('hampers-coming-soon')).toBeVisible({ timeout: 6000 });
  });

  test('account gifts page hides "Explore gift hampers" while there are none', async ({ page }) => {
    await page.route('**/public/products?*kind=HAMPER*', (r) => r.fulfill({ json: { items: [] } }));
    await page.goto('/dev-login/?realm=customer');
    await page.getByRole('button', { name: /Aiko/ }).click(); // a customer with no gift orders
    await page.waitForURL(/\/account\//);
    await page.goto('/account/gifts/');
    await expect(page.getByText('You have not sent any gifts yet.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Explore gift hampers' })).toHaveCount(0);
  });
});

test('the contact form fills in a signed-in customer\'s name and e-mail; a visitor sees empty fields', async ({ page, browser }) => {
  await page.goto('/contact/');
  await expect(page.getByLabel(/^Your name/)).toHaveValue('');
  await expect(page.getByLabel(/^Email/)).toHaveValue('');

  const customer = await (await browser.newContext()).newPage();
  await customer.goto('/dev-login/?realm=customer');
  await customer.getByRole('button', { name: /Rahul Nair/ }).click();
  await expect(customer.getByRole('heading', { name: /Namaste/ })).toBeVisible();
  await customer.goto('/contact/');
  await expect(customer.getByLabel(/^Your name/)).toHaveValue('Rahul Nair');
  await expect(customer.getByLabel(/^Email/)).not.toHaveValue('');
  await customer.getByLabel(/^Your name/).fill('Someone Else'); // typing is never overwritten
  await expect(customer.getByLabel(/^Your name/)).toHaveValue('Someone Else');
});

test('phone numbers need a country code: profile and the quote form refuse one without it', async ({ browser }) => {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Rahul Nair/ }).click();
  await expect(page.getByRole('heading', { name: /Namaste/ })).toBeVisible();

  await page.goto('/account/profile/');
  const phone = page.getByLabel(/^Phone number/).first();
  await expect(phone).toBeVisible();
  await expect(page.getByText('Include the country code, for example +91 98470 12345').first()).toBeVisible();
  await phone.fill('9847012345');
  expect(await phone.evaluate((el: HTMLInputElement) => el.validity.patternMismatch)).toBe(true);
  await phone.fill('+91 98470 12345');
  expect(await phone.evaluate((el: HTMLInputElement) => el.validity.patternMismatch)).toBe(false);

  // The quote form (checked by the page itself, not the browser): the error appears under the field.
  await page.goto('/shipping-calculator/?country=GB&weight=5&service=ECONOMY#quote');
  await page.getByLabel(/^WhatsApp or phone/).fill('98470 12345');
  await page.getByRole('button', { name: 'Send quote request' }).click();
  await expect(page.getByText('Include the country code, for example +91 98470 12345').first()).toBeVisible();
});
