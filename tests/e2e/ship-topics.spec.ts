import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const axePath = createRequire(import.meta.url).resolve('axe-core');

/**
 * "Can I send X to Y?" pages. `npm run build:e2e` builds the site from tests/e2e/fixtures/ship-check-topics.json
 * (SHIP_CHECK_FIXTURE), where only these rules are verified:
 *   import.GB.clothing, import.EU.clothing, import.GB.snacks_veg, import.JP.cosmetics,
 *   import.GB.dairy_ghee + carrier.ALL.dairy_ghee
 * and import.GB.books, import.GB.spices and import.CA.dairy_ghee are not.
 */
const PUBLISHED = ['sarees-and-set-mundu-to-uk', 'sarees-and-set-mundu-to-ireland', 'banana-chips-and-snacks-to-uk', 'hair-oil-and-cosmetics-to-japan', 'ghee-to-uk'];
// Unverified rule (books, spices, ghee to Canada), or no import rule in the fixture at all (pickles, Ayurvedic).
const ABSENT = ['malayalam-books-to-uk', 'spices-to-uk', 'ghee-to-canada', 'pickles-to-uk', 'ayurvedic-medicine-to-uk'];

const ld = async (page: Page) => (await page.locator('script[type="application/ld+json"]').allTextContents()).map((s) => JSON.parse(s) as Record<string, unknown>);

test.describe('"Can I send X to Y?" pages', () => {
  test('a ✅ topic shows the verdict, rules, last-checked date, calls to action and a prefilled checker', async ({ page }) => {
    await page.goto('/can-i-ship-this/sarees-and-set-mundu-to-uk/');
    await expect(page).toHaveTitle('Can I send sarees or set-mundu to the UK from India? | RootsLocker');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Can I send sarees or set-mundu from India to the UK?');
    await expect(page.getByTestId('ship-topic-answer')).toHaveText('Yes. Sarees and set-mundu can be sent from India to the UK.');
    await expect(page.getByTestId('ship-topic-checked')).toHaveText('Rules last checked by our team on 1 December 2026.');
    await expect(page.getByTestId('ship-check-result')).toHaveAttribute('data-status', 'allowed');
    await expect(page.getByTestId('ship-check-status')).toHaveText('Allowed');
    await expect(page.getByTestId('group-import')).toContainText('Destination customs');
    await expect(page.getByTestId('ship-check-disclaimer')).toBeVisible();
    await expect(page.getByTestId('ship-check-result').getByTestId('whatsapp-button')).toHaveAttribute('href', /wa\.me\/917994972262\?text=.*saree/);
    // GB notice (active) is shown, as in the live checker.
    await expect(page.getByTestId('ship-check-notices')).toContainText('Northern Ireland');
    await expect(page.getByTestId('ship-topic-next').getByRole('link', { name: 'Ask us to buy it' })).toHaveAttribute('href', '/personal-shopper/request/');
    await expect(page.getByTestId('ship-topic-next').getByRole('link', { name: 'Estimate shipping to the UK' })).toHaveAttribute('href', '/shipping-calculator/?country=GB');
    await expect(page.getByTestId('ship-topic-instead')).toHaveCount(0);

    const desc = await page.locator('meta[name="description"]').getAttribute('content');
    expect(desc).toMatch(/^Yes: sarees or set-mundu can be sent from India to the UK/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'http://localhost:3100/can-i-ship-this/sarees-and-set-mundu-to-uk/');
    const faq = (await ld(page)).find((d) => d['@type'] === 'FAQPage') as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    expect(faq.mainEntity).toHaveLength(1);
    expect(faq.mainEntity[0]!.name).toBe('Can I send sarees or set-mundu from India to the UK?');
    expect(faq.mainEntity[0]!.acceptedAnswer.text).toMatch(/^Yes\. Sarees and set-mundu can be sent/);

    // The checker box hands off to the live checker with the product and country filled in.
    const box = page.getByTestId('ship-topic-checker');
    await expect(box.getByLabel('Product name')).toHaveValue('saree');
    await box.getByRole('button', { name: 'Check this product' }).click();
    await expect(page).toHaveURL(/\/can-i-ship-this\/\?q=saree&country=GB$/);
    await expect(page.getByLabel('Product name, description or link')).toHaveValue('saree');
  });

  test('Ireland uses the EU rule', async ({ page }) => {
    await page.goto('/can-i-ship-this/sarees-and-set-mundu-to-ireland/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Can I send sarees or set-mundu from India to Ireland?');
    await expect(page.getByTestId('rule-import.EU.clothing')).toContainText('EU rule');
  });

  test('a ⚠️ topic shows its quantity limit', async ({ page }) => {
    await page.goto('/can-i-ship-this/hair-oil-and-cosmetics-to-japan/');
    await expect(page.getByTestId('ship-check-result')).toHaveAttribute('data-status', 'limited');
    await expect(page.getByTestId('ship-topic-quantity')).toContainText('Destination customs: up to 24 pieces per item');
    await expect(page.getByTestId('ship-topic-next')).toBeVisible();
  });

  test('a ❌ topic links to what to send instead and to the prohibited items, with no buy button', async ({ page }) => {
    await page.goto('/can-i-ship-this/ghee-to-uk/');
    await expect(page.getByTestId('ship-check-result')).toHaveAttribute('data-status', 'prohibited');
    await expect(page.getByTestId('ship-check-status')).toHaveText('We can’t ship this to United Kingdom');
    await expect(page.getByTestId('group-carrier')).toBeVisible();
    await expect(page.getByTestId('ship-topic-next')).toHaveCount(0);
    const instead = page.getByTestId('ship-topic-instead');
    // Banana chips are published and ✅; spices and pickles are not published, so they get no link.
    await expect(instead.getByRole('link', { name: /Banana chips and snacks/ })).toHaveAttribute('href', '/can-i-ship-this/banana-chips-and-snacks-to-uk/');
    await expect(instead.getByRole('link')).toHaveCount(2); // banana chips + the prohibited items link
    await expect(instead.getByRole('link', { name: 'See everything we can’t ship' })).toHaveAttribute('href', '/prohibited-items/');
  });

  test('unverified topics have no page, no sitemap entry and no link', async ({ page, request }) => {
    for (const slug of ABSENT) {
      const res = await request.get(`/can-i-ship-this/${slug}/`);
      expect(res.status(), slug).toBe(404);
    }
    const sitemap = await (await request.get('/sitemap.xml')).text();
    for (const slug of PUBLISHED) expect(sitemap, slug).toContain(`/can-i-ship-this/${slug}/`);
    for (const slug of ABSENT) expect(sitemap, slug).not.toContain(`/can-i-ship-this/${slug}/`);
    expect(sitemap).toContain('/can-i-ship-this/to/uk/');
    expect(sitemap).not.toContain('/can-i-ship-this/to/canada/');

    for (const path of ['/can-i-ship-this/', '/can-i-ship-this/to/uk/', '/onam/', '/diwali/', '/prohibited-items/', '/can-i-ship-this/ghee-to-uk/']) {
      await page.goto(path);
      const hrefs = await page.locator('a[href*="/can-i-ship-this/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
      for (const slug of ABSENT) expect(hrefs.filter((h) => h.includes(slug)), `${path} links to ${slug}`).toEqual([]);
    }
    expect((await request.get('/can-i-ship-this/to/canada/')).status()).toBe(404);
  });

  test('the country hub lists every published topic for the country with its verdict', async ({ page }) => {
    await page.goto('/can-i-ship-this/to/uk/');
    await expect(page).toHaveTitle('What can I send from India to the UK? | RootsLocker');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What you can and can’t send from India to the UK');
    const list = page.getByTestId('ship-topic-hub');
    await expect(list.getByRole('link')).toHaveCount(3);
    await expect(list.getByTestId('topic-link-ghee-to-uk')).toContainText('Not allowed');
    await expect(list.getByTestId('topic-link-sarees-and-set-mundu-to-uk')).toContainText('Allowed');
    await page.goto('/can-i-ship-this/ghee-to-uk/');
    await page.getByTestId('ship-topic-hub-link').click();
    await expect(page).toHaveURL(/\/can-i-ship-this\/to\/uk\/$/);
  });

  test('the checker, festival and prohibited items pages link to the relevant published topics', async ({ page }) => {
    await page.goto('/can-i-ship-this/');
    const index = page.getByTestId('ship-topic-index');
    for (const slug of PUBLISHED) await expect(index.getByTestId(`topic-link-${slug}`)).toBeVisible();
    await expect(page.getByTestId('ship-topic-hubs').getByRole('link')).toHaveText(['Everything for the UK', 'Everything for Ireland', 'Everything for Japan']);

    await page.goto('/onam/');
    await expect(page.getByTestId('ship-topic-onam').getByTestId('topic-link-sarees-and-set-mundu-to-uk')).toBeVisible();
    await expect(page.getByTestId('ship-topic-onam').getByTestId('topic-link-hair-oil-and-cosmetics-to-japan')).toHaveCount(0);
    await page.goto('/diwali/');
    await expect(page.getByTestId('ship-topic-diwali').getByTestId('topic-link-ghee-to-uk')).toBeVisible();
    // /prohibited-items/ links only the ❌ topics.
    await page.goto('/prohibited-items/');
    const prohibited = page.getByTestId('ship-topic-prohibited');
    await expect(prohibited.getByRole('link')).toHaveCount(1);
    await expect(prohibited.getByTestId('topic-link-ghee-to-uk')).toBeVisible();
  });
});

test.describe('"Can I send X to Y?" accessibility (axe)', () => {
  // axe-core is injected as an inline script, which the page's script-hash policy blocks on purpose (see csp.spec.ts).
  test.use({ bypassCSP: true });
  for (const path of ['/can-i-ship-this/ghee-to-uk/', '/can-i-ship-this/hair-oil-and-cosmetics-to-japan/', '/can-i-ship-this/to/uk/']) {
    test(`no serious or critical issues on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('contentinfo')).toBeVisible();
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
