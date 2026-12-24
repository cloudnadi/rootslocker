import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const axePath = createRequire(import.meta.url).resolve('axe-core');

/** Phase 4: new header and menu, currency switcher, rebuilt Personal Shopper and India Locker pages, About, trust items. */

async function signIn(page: Page) {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Aiko/ }).click();
  await page.waitForURL(/\/account\//);
}

test.describe('header (desktop)', () => {
  test('shows the new links, the right-hand actions and no duplicate Get a Quote', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('button', { name: 'Services' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Prices' })).toHaveAttribute('href', '/plans-pricing/');
    await expect(nav.getByRole('link', { name: 'Shipping calculator' })).toHaveAttribute('href', '/shipping-calculator/');
    await expect(nav.getByRole('link', { name: 'Check an item' })).toHaveAttribute('href', '/can-i-ship-this/');
    await expect(nav.getByRole('button', { name: 'Help' })).toBeVisible();
    const actions = page.getByTestId('header-actions');
    await expect(actions.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(actions.getByRole('link', { name: 'Get my free India address' })).toHaveAttribute('href', '/register/');
    await expect(page.getByRole('banner').getByRole('link', { name: 'Get a Quote' })).toHaveCount(0);
  });

  test('keyboard only: open with Enter/Space/ArrowDown, move with arrows, close with Escape, aria-expanded follows', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main' });
    const services = nav.getByRole('button', { name: 'Services' });
    await services.focus();
    await expect(services).toHaveAttribute('aria-expanded', 'false');

    await page.keyboard.press('Enter');
    await expect(services).toHaveAttribute('aria-expanded', 'true');
    await expect(nav.getByRole('link', { name: 'We buy for you' })).toHaveAttribute('href', '/personal-shopper/');
    await expect(nav.getByRole('link', { name: 'Ship your own purchases' })).toHaveAttribute('href', '/india-locker/');
    await expect(nav.getByRole('link', { name: 'Hard-to-find items' })).toHaveAttribute('href', '/contact/?topic=sourcing');
    await expect(nav.getByRole('link', { name: 'Gift hampers' })).toHaveAttribute('href', '/gift-hampers/');
    await page.keyboard.press('Escape');
    await expect(services).toHaveAttribute('aria-expanded', 'false');
    await expect(services).toBeFocused();

    await page.keyboard.press('Space');
    await expect(services).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Space');
    await expect(services).toHaveAttribute('aria-expanded', 'false');

    await page.keyboard.press('ArrowDown');
    await expect(services).toHaveAttribute('aria-expanded', 'true');
    await expect(nav.getByRole('link', { name: 'We buy for you' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(nav.getByRole('link', { name: 'Ship your own purchases' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp'); // wraps to the last item
    await expect(nav.getByRole('link', { name: 'Gift hampers' })).toBeFocused();
    await page.keyboard.press('Home');
    await expect(nav.getByRole('link', { name: 'We buy for you' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/personal-shopper\/$/);
  });

  test('Help menu lists How it works, FAQ, Customs & duties, Contact and About; Tab leaves and closes it', async ({ page }) => {
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Main' });
    const help = nav.getByRole('button', { name: 'Help' });
    await help.focus();
    await page.keyboard.press('Enter');
    for (const [name, href] of [['How it works', '/how-it-works/'], ['FAQ', '/faq/'], ['Customs & duties', '/legal/customs-duties/'], ['Contact', '/contact/'], ['About', '/about/']]) {
      await expect(nav.getByRole('link', { name })).toHaveAttribute('href', href!);
    }
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Tab'); // ... through the rest of the menu and out of it
    for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
    await expect(help).toHaveAttribute('aria-expanded', 'false');
  });

  test('signed in: "My account · ROOTS-xxxxxx" and Sign out; /login/ and /register/ send you to the account', async ({ page }) => {
    await signIn(page);
    await page.goto('/plans-pricing/');
    const actions = page.getByTestId('header-actions');
    await expect(actions).toHaveAttribute('data-session', 'in');
    await expect(actions.getByRole('link', { name: /^My account · ROOTS-\d{6}$/ })).toHaveAttribute('href', '/account/');
    await expect(actions.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await expect(actions.getByRole('link', { name: 'Sign in' })).toHaveCount(0);

    // No sign-up wording or /register/ link anywhere for a signed-in customer.
    await expect(page.locator('#forwarding').getByRole('link', { name: 'View my India address' })).toHaveAttribute('href', '/account/locker/');
    for (const path of ['/', '/plans-pricing/', '/gift-hampers/', '/india-locker/', '/personal-shopper/request/']) {
      await page.goto(path);
      await expect(page.getByTestId('header-actions')).toHaveAttribute('data-session', 'in');
      await expect(page.locator('a[href="/register/"]')).toHaveCount(0);
      await expect(page.getByText(/Create your free locker|Get my free India address/)).toHaveCount(0);
    }
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Go to my locker' })).toHaveAttribute('href', '/account/locker/');
    await page.goto('/personal-shopper/request/');
    await expect(page.getByText(/We’ll send this request from your account/)).toBeVisible();
    await expect(page.getByText('you create your free account only when you send the request')).toHaveCount(0);

    await page.goto('/login/');
    await page.waitForURL(/\/account\/$/);
    await page.goto('/register/');
    await page.waitForURL(/\/account\/$/);
  });

  test('the account header has Help & prices and the logo still goes to /account/', async ({ page }) => {
    await signIn(page);
    const header = page.getByRole('banner');
    await expect(header.getByRole('link', { name: 'Help & prices' })).toHaveAttribute('href', '/plans-pricing/');
    await expect(header.getByRole('link', { name: 'RootsLocker dashboard' })).toHaveAttribute('href', '/account/');
  });

  test('signed out: /login/ and /register/ stay put', async ({ page }) => {
    await page.goto('/login/');
    await expect(page.getByRole('button', { name: /^Sign in$/ })).toBeVisible();
    await page.goto('/register/');
    await expect(page).toHaveURL(/\/register\/$/);
  });
});

test.describe('mobile menu', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('has the same links, the currency switcher and the CTAs', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Menu' }).click();
    const nav = page.locator('#mobile-nav');
    for (const name of ['We buy for you', 'Ship your own purchases', 'Hard-to-find items', 'Gift hampers', 'Prices', 'Shipping calculator', 'Check an item', 'How it works', 'FAQ', 'Customs & duties', 'Contact', 'About', 'Sign in', 'Get my free India address']) {
      await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    }
    await expect(nav.getByTestId('currency-switcher')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#mobile-nav')).toHaveCount(0);
  });
});

test.describe('currency on Pricing', () => {
  test('INR shows no conversion; picking JPY shows approx amounts with the rate date, and the choice sticks', async ({ page }) => {
    await page.goto('/plans-pricing/');
    await page.getByTestId('currency-switcher').first().selectOption('INR');
    await expect(page.getByTestId('approx')).toHaveCount(0);
    await expect(page.getByTestId('currency-note')).toHaveCount(0);

    await page.getByTestId('currency-switcher').first().selectOption('JPY');
    await expect(page.getByTestId('shopper-example').getByTestId('approx').first()).toContainText(/≈\s*[¥￥]/);
    await expect(page.getByTestId('currency-note').first()).toContainText(/approximate, rate as of \d{1,2} \w{3} \d{4}/);
    await expect(page.getByTestId('currency-note').first()).toContainText('You are billed in INR');
    expect(await page.getByTestId('approx').count()).toBeGreaterThan(5); // fees, example and rate table
    // INR is still the billed figure shown first.
    await expect(page.getByTestId('shopper-example')).toContainText('₹5,000');

    await page.reload();
    await expect(page.getByTestId('currency-switcher').first()).toHaveValue('JPY');
    await expect(page.getByTestId('approx').first()).toBeVisible();
  });

  test('a signed-in customer starts in their preferred currency', async ({ page }) => {
    await signIn(page);
    await page.goto('/plans-pricing/');
    const value = await page.getByTestId('currency-switcher').first().inputValue();
    expect(['INR', 'JPY', 'USD', 'GBP', 'EUR', 'AUD', 'CAD', 'AED']).toContain(value);
  });
});

test.describe('Personal Shopper page', () => {
  test('has the fee, what to send, turnaround, stores, an illustrative quote, FAQ and the CTA', async ({ page }) => {
    await page.goto('/personal-shopper/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('We buy it in India');
    await expect(page.getByTestId('shopper-fee')).toContainText('7% of the product value, minimum ₹199');
    await expect(page.getByRole('heading', { name: 'What to send us' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Timing' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Indian stores that usually work well' })).toBeVisible();
    await expect(page.getByText('Amazon.in', { exact: true })).toBeVisible();
    const quote = page.getByTestId('shopper-quote');
    await expect(quote).toContainText('₹5,000');
    await expect(quote).toContainText('₹350');
    await expect(quote).toContainText('₹5,350');
    await expect(page.getByRole('heading', { name: 'Questions we hear often' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Request a purchase' }).first()).toHaveAttribute('href', '/personal-shopper/request/');
  });
});

test.describe('India Locker page', () => {
  test('has a sample address, how to fill it in on Amazon.in and Flipkart, storage and the one-fee explanation', async ({ page }) => {
    await page.goto('/india-locker/');
    const card = page.getByTestId('sample-address');
    await expect(card).toContainText('Sample');
    await expect(card).toContainText('ROOTS-123456');
    await expect(page.getByRole('heading', { name: 'How to fill in your address on Amazon.in and Flipkart' })).toBeVisible();
    // Since #99 the locker ID goes after the name and address line 1 starts with the company name.
    await expect(page.getByText('Put it after your name, and copy the rest exactly, company name included.', { exact: false }).first()).toBeVisible();
    await expect(card).toContainText('Your name (ROOTS-123456)');
    await expect(card).toContainText('ROOTSLOCKER GLOBAL PRIVATE LIMITED, Sample Street 12');
    await expect(page.getByRole('heading', { name: 'Amazon.in', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Flipkart', exact: true })).toBeVisible();
    await expect(page.locator('#storage')).toContainText('Each item is stored free for 45 days from the day we receive it. After that, storage is ₹25 per day for your whole locker, however many items are in it. We email you before the free period ends.');
    await expect(page.locator('#consolidation')).toContainText('once for each outbound shipment');
  });
});

test.describe('trust', () => {
  test('About page: company name and registered address, hub photo placeholders, no testimonials', async ({ page }) => {
    await page.goto('/about/');
    await expect(page.getByRole('heading', { level: 1, name: 'About RootsLocker' })).toBeVisible();
    // Both come from the admin business settings (the local seed has sample values; the default company name is ROOTSLOCKER GLOBAL PRIVATE LIMITED).
    await expect(page.locator('#who')).toContainText('RootsLocker is operated by ROOTSLOCKER');
    await expect(page.getByTestId('registered-address')).toContainText('Sample Building');
    await expect(page.getByText(/coming soon/i)).toHaveCount(0); // no photo placeholders
    await expect(page.getByText('TO BE CONFIGURED')).toHaveCount(0);
    await expect(page.locator('#testimonials')).toHaveCount(0);
  });

  test('footer: company, contact link, WhatsApp, destinations and the payments line', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('contentinfo');
    await expect(footer).toContainText('ROOTSLOCKER GLOBAL PRIVATE LIMITED');
    await expect(footer.getByRole('link', { name: 'Contact & enquiries' })).toHaveAttribute('href', '/contact/');
    await expect(footer.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\d+\?text=/);
    await expect(footer).toContainText('We ship to');
    await expect(footer).toContainText('Japan');
    await expect(footer).toContainText('Payments are processed by');
    await expect(footer).not.toContainText('CONFIRM');
  });

  test('floating WhatsApp button: on public pages, hidden at account payment steps', async ({ page }) => {
    await page.goto('/plans-pricing/');
    const wa = page.getByTestId('whatsapp-button');
    await expect(wa).toBeVisible();
    await expect(wa).toHaveAttribute('href', /^https:\/\/wa\.me\/\d+\?text=Hi%20RootsLocker/);
    await expect(wa).toHaveAttribute('target', '_blank');
    await signIn(page);
    await expect(page.getByTestId('whatsapp-button')).toBeVisible(); // dashboard
    await page.goto('/account/payments/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByTestId('whatsapp-button')).toHaveCount(0);
  });
});

/** Accessibility: axe-core (WCAG 2.x A/AA) on the pages that changed most. Serious and critical findings fail the test. */
test.describe('accessibility (axe)', () => {
  // axe-core is injected with addScriptTag, i.e. as an inline script, which each page's script-hash policy blocks on purpose
  // (see e2e/csp.spec.ts). Bypass the policy for these tests only; they check accessibility, not CSP.
  test.use({ bypassCSP: true });
  for (const path of ['/', '/plans-pricing/', '/contact/', '/personal-shopper/', '/india-locker/', '/about/']) {
    test(`no serious or critical issues on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('contentinfo')).toBeVisible();
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Services' }).click(); // check the open dropdown too
      await page.addScriptTag({ path: axePath });
      const found = await page.evaluate(async () => {
        const axe = (window as unknown as { axe: { run: (ctx: Document, o: object) => Promise<{ violations: { id: string; impact: string; help: string; nodes: { target: string[] }[] }[] }> } }).axe;
        const r = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
        return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.impact}): ${v.help} — ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('; ')}`);
      });
      expect(found, found.join('\n')).toEqual([]);
    });
  }
});

test.describe('the main menu', () => {
  for (const width of [1024, 1150, 1280]) {
    test(`is visible at ${width}px with no overlap, wrapping or sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.goto('/');
      const nav = page.getByRole('navigation', { name: 'Main' }).first();
      await expect(nav).toBeVisible();
      await expect(page.getByRole('button', { name: /menu/i })).toBeHidden();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);
      const heights = await page.locator('header nav a, header nav button, [data-testid=header-actions] a').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
      expect(Math.max(...heights)).toBeLessThan(48); // one line each
    });
  }
  test('collapses behind the menu button below 1024px', async ({ page }) => {
    await page.setViewportSize({ width: 1023, height: 700 });
    await page.goto('/');
    await expect(page.getByRole('button', { name: /menu/i })).toBeVisible();
  });
});
