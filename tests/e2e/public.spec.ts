import { expect, test } from '@playwright/test';

test.describe('public website', () => {
  test('homepage explains the service and links to the quote and pricing pages', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('RootsLocker | Your Personal Shopper & Shipping Partner in India');
    await expect(page.getByRole('heading', { level: 1, name: 'Shop from India, and we’ll ship it to you, wherever you are.' })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main.getByRole('link', { name: 'Get a Shipping Quote' })).toHaveAttribute('href', '/shipping-calculator/');
    await expect(main.getByRole('link', { name: 'Explore Pricing' })).toHaveAttribute('href', '/plans-pricing/');
    await expect(page.getByRole('heading', { name: 'Getting products from India should be easier.' })).toBeVisible();
    for (const s of ['Personal Shopping', 'Parcel Forwarding', 'Parcel Consolidation', 'Local Sourcing & Concierge', 'Festival Hampers & Gifting']) {
      await expect(page.getByRole('heading', { level: 3, name: s, exact: true })).toBeVisible();
    }
    // Planned / enquiry-only services are never presented as available.
    const gifting = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Festival Hampers & Gifting' }) });
    await expect(gifting.getByText('On request', { exact: true })).toBeVisible();
    // A service you can start online carries no "Available" badge.
    await expect(page.locator('#services').getByText('Available', { exact: true })).toHaveCount(0);
    for (const c of ['Japan', 'United States', 'United Kingdom', 'Canada', 'Australia', 'United Arab Emirates']) {
      await expect(page.locator('#destinations').getByRole('link', { name: `Check shipping to ${c}` })).toBeVisible();
    }
    await expect(page.locator('#faq details')).toHaveCount(10);
    await page.getByText('Are customs duties and destination taxes included?').click();
    await expect(page.getByText(/unless a written quote explicitly says so/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ready to bring something home from India?' })).toBeVisible();
  });

  test('plans & pricing shows configured fees, the illustrative example and labelled rates', async ({ page }) => {
    await page.goto('/plans-pricing/');
    await expect(page).toHaveTitle('Pricing | RootsLocker');
    await expect(page.getByRole('heading', { level: 1, name: 'Simple services. Transparent pricing.' })).toBeVisible();
    // All-in 1 kg examples at the top: Japan by India Post ₹1,404 + 7.5% handling (₹105) + ₹249 forwarding = ₹1,758.
    await expect(page.getByTestId('all-in-examples')).toContainText('All-in, door to door, 1 kg parcel');
    await expect(page.getByTestId('all-in-examples').locator('li').filter({ hasText: 'Japan' })).toContainText('from ₹1,758');
    await expect(page.locator('#forwarding')).toContainText('₹249');
    // The storage rule, the same in all three places (the local API serves the published 45 days and ₹25).
    const storageRule = 'Free for 45 days per item, then ₹25 per day for your whole locker';
    await expect(page.locator('#forwarding')).toContainText(storageRule);
    await expect(page.locator('#optional').getByRole('listitem').filter({ hasText: 'Additional storage' })).toContainText(storageRule);
    await expect(page.getByTestId('fee-table').getByRole('row', { name: /^Storage/ })).toContainText(storageRule);
    await expect(page.locator('#personal-shopper')).toContainText('7%');
    await expect(page.locator('#personal-shopper')).toContainText('minimum ₹199 per request');
    await expect(page.getByTestId('shopper-example')).toContainText('₹5,000');
    await expect(page.getByTestId('shopper-example')).toContainText('₹350');
    // A customer outside India: ₹5,000 + ₹350 shopper fee + ₹249 forwarding fee, no GST (exports) = ₹5,599.
    await expect(page.getByTestId('shopper-example')).toContainText('₹249');
    await expect(page.getByTestId('shopper-example')).toContainText('₹5,599');
    await expect(page.locator('#personal-shopper')).toContainText('Customers in India pay GST at 18%');
    // The tax adviser's wording (Dec 2026).
    await expect(page.getByTestId('fee-table')).toContainText('Services that qualify as exports are charged without GST.');
    await expect(page.getByTestId('included-services')).toContainText('Customs paperwork');
    await expect(page.locator('#concierge')).toContainText('₹999');
    // The rate table opens at 5 kg (the 2 kg preset was removed): every featured destination has both services priced.
    const japan = page.locator('#rates tr').filter({ hasText: 'Japan' });
    // All-in prices (carrier + our handling + ₹249 forwarding fee); the carrier rate alone is never shown.
    await expect(japan).toContainText('₹3,687'); // Economy: India Post ₹3,198 + 7.5% handling (₹240) + ₹249
    await expect(japan).toContainText('₹9,767'); // Express: FedEx ₹8,653 + ₹865 + ₹249
    await expect(japan).not.toContainText('₹3,198');
    await expect(japan).not.toContainText('From ₹');
    const uk = page.locator('#rates tr').filter({ hasText: 'United Kingdom' });
    await expect(uk).toContainText('₹5,126'); // Economy: ₹4,537 + 7.5% handling (₹340) + ₹249
    await expect(uk).toContainText('₹9,306'); // Express: FedEx ₹8,234 + ₹823 + ₹249
    await expect(page.locator('#rates')).not.toContainText('supplied by the owner');
    await expect(page.locator('#rates')).not.toContainText('special account rates');
    await page.locator('#rates').getByText('10 kg', { exact: true }).click();
    await expect(page.locator('#rates tr').filter({ hasText: 'United Arab Emirates' })).toContainText('₹13,922'); // ₹12,430 + ₹1,243 + ₹249
    await expect(page.getByText(/Planning estimates only/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Refund Policy' }).first()).toBeVisible();
  });

  test('old pricing URLs redirect to the new pages', async ({ page }) => {
    await page.goto('/pricing/');
    await expect(page).toHaveURL(/\/plans-pricing\/$/);
    await page.goto('/international-shipping/');
    await expect(page).toHaveURL(/\/shipping-calculator\/$/);
  });

  test('header and footer navigation work', async ({ page, isMobile }) => {
    await page.goto('/');
    const openMenu = async () => {
      if (isMobile) await page.getByRole('button', { name: 'Menu' }).click();
    };
    await openMenu();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Prices' }).click();
    await expect(page).toHaveURL(/\/plans-pricing\/$/);
    await openMenu();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Shipping calculator' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Estimate your shipping cost from India.' })).toBeVisible();
    await openMenu();
    if (!isMobile) await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Help' }).click();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'How it works' }).click();
    await expect(page).toHaveURL(/\/how-it-works\/$/);
    const footer = page.getByRole('contentinfo');
    for (const name of ['Shipping Policy', 'Privacy Policy', 'Terms & Conditions', 'Restricted Products Policy', 'Customs & Duties']) {
      await expect(footer.getByRole('link', { name })).toBeVisible();
    }
    await expect(footer).toContainText('From Indian Roots to Your Doorstep.');
    await expect(footer).toContainText('ROOTSLOCKER GLOBAL PRIVATE LIMITED');
    await footer.getByRole('link', { name: 'Shipping Policy' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Shipping Policy' })).toBeVisible();
  });

  test('legal pages show the built-in drafts with live configuration', async ({ page }) => {
    await page.goto('/legal/terms/');
    await expect(page.getByRole('heading', { level: 1, name: 'Terms & Conditions' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '24. Grievance officer and contact' })).toBeVisible();
    await expect(page.getByText('Sample Grievance Officer').first()).toBeVisible();
    // No free-storage promise until the storage policy is confirmed in configuration.
    await page.goto('/legal/locker-terms/');
    await expect(page.getByText(/storage allowance and any storage fees are confirmed with you/)).toBeVisible();
    await expect(page.getByText(/stored free for/)).toHaveCount(0);
  });

  test('shop lists products and shows restriction warnings', async ({ page }) => {
    await page.goto('/shop/');
    await page.getByRole('link', { name: /Diwali Sweets Box/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: /Diwali Sweets Box/ })).toBeVisible();
    await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: 'Shipping restrictions' })).toBeVisible();
  });

  test('product pages are pre-rendered for search engines', async ({ request }) => {
    // The static HTML, as a crawler without JavaScript receives it.
    const html = await (await request.get('/shop/kerala-banana-chips/')).text();
    expect(html).toMatch(/<h1[^>]*>Kerala Banana Chips \(SAMPLE\)<\/h1>/);
    expect(html).toContain('<title>Kerala Banana Chips (SAMPLE) | RootsLocker</title>');
    expect(html).toContain('<meta name="description" content="Thin, crisp banana chips fried in coconut oil."/>');
    expect(html).toContain('<link rel="canonical" href="http://localhost:3100/shop/kerala-banana-chips/"/>');
    expect(html).toContain('₹349');
    expect(html).toContain('"@type":"Product"');
    expect(html).toContain('"url":"http://localhost:3100/shop/kerala-banana-chips/"');

    const listing = await (await request.get('/shop/')).text();
    expect(listing).toContain('href="/shop/kerala-banana-chips/"');
    expect(await (await request.get('/onam/')).text()).toContain('href="/shop/onam-sadya-hamper/"');
    expect(await (await request.get('/sitemap.xml')).text()).toContain('<loc>http://localhost:3100/shop/kerala-banana-chips/</loc>');
  });

  test('a pre-rendered product loads live data and can be added to the cart', async ({ page }) => {
    await page.goto('/shop/kerala-banana-chips/');
    await expect(page.getByTestId('product-detail')).toHaveAttribute('data-live', 'true');
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await expect(page.getByRole('link', { name: 'Cart (1)' }).first()).toBeVisible();
  });

  test('the old product URL sends pre-rendered products to their page and still shows other products', async ({ page }) => {
    await page.goto('/shop/item/?slug=kerala-banana-chips');
    await expect(page).toHaveURL(/\/shop\/kerala-banana-chips\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Kerala Banana Chips (SAMPLE)' })).toBeVisible();

    await page.goto('/shop/item/?slug=not-in-the-shop');
    await expect(page.getByText('Product not available')).toBeVisible();
  });

  test('contact form creates a ticket', async ({ page }) => {
    await page.goto('/contact/');
    await page.getByLabel('Your name').fill('E2E Visitor');
    await page.getByLabel('Email').fill('visitor@example.com');
    await page.getByLabel('Subject').fill('Question');
    await page.getByLabel('Message').fill('Can you ship to Osaka?');
    // Consent is required before the message is sent.
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText(/Your reference is T-/)).toHaveCount(0);
    await page.getByLabel(/I agree to the Privacy Policy/).check();
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText(/Your reference is T-/)).toBeVisible();
  });

  test('robots and sitemap exist', async ({ request }) => {
    expect((await request.get('/robots.txt')).ok()).toBe(true);
    const sitemap = await request.get('/sitemap.xml');
    const xml = await sitemap.text();
    for (const p of ['/plans-pricing/', '/shipping-calculator/', '/personal-shopper/']) expect(xml).toContain(p);
    expect(xml).not.toContain('/pricing/</loc>');
  });
});

test.describe('worldwide: no market is assumed', () => {
  test.use({ locale: 'en' });
  test('no destination is pre-selected', async ({ page }) => {
    await page.goto('/shipping-calculator/');
    await expect(page.getByLabel('Destination country')).toHaveValue('');
    await page.goto('/register/');
    await expect(page.getByLabel('Country you live in')).toHaveValue('');
  });
});

test.describe('BUG-014: registering never reveals an existing account', () => {
  async function register(page: import('@playwright/test').Page, email: string) {
    await page.goto('/register/');
    await page.getByLabel('Full name').fill('Enumeration Check');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Country you live in').selectOption('JP');
    await page.getByLabel('Phone number').fill('+81 90 5555 0000');
    await page.getByLabel('Password', { exact: true }).fill('Abcdefghij1!');
    await page.getByLabel('Confirm password').fill('Abcdefghij1!');
    await page.getByLabel(/I agree to the Terms/).check();
    await page.getByRole('button', { name: 'Get my free India address' }).click();
    await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
    return (await page.locator('main').innerText()).replaceAll(email, '<email>');
  }

  test('a taken email and a new one get the same screen and the same wrong-code message', async ({ page }) => {
    const taken = 'already.registered@example.com';
    await page.goto('/login/');
    await page.evaluate((e) => localStorage.setItem('rl.localdev.users', JSON.stringify({ [e]: { email: e, password: 'Zyxwvutsrq9!', fullName: 'Owner', country: 'JP', currency: 'JPY', confirmed: true } })), taken);
    const fresh = `new.person.${Date.now()}@example.com`;

    const takenScreen = await register(page, taken);
    expect(takenScreen).not.toMatch(/already exists/i);
    await page.getByLabel('Verification code').fill('000000');
    await page.getByRole('button', { name: 'Verify email' }).click();
    await expect(page.getByText('That code is not right or has expired. Check your latest email, or ask for a new code.')).toBeVisible();
    await page.getByRole('button', { name: 'Resend code' }).click();
    await expect(page.getByText('If this email is waiting to be verified, a new code is on its way.')).toBeVisible();
    await expect(page.getByTestId('verify-have-account').getByRole('link', { name: 'Reset your password' })).toBeVisible();

    const freshScreen = await register(page, fresh);
    expect(freshScreen).toBe(takenScreen);
    await page.getByLabel('Verification code').fill('000000');
    await page.getByRole('button', { name: 'Verify email' }).click();
    await expect(page.getByText('That code is not right or has expired. Check your latest email, or ask for a new code.')).toBeVisible();
  });
});
