import { expect, test, type Page } from '@playwright/test';

/**
 * The fixed layers at the bottom of /account/locker/ (phone tab bar, "Ship N items" bar, WhatsApp button) never overlap,
 * the whole "Request shipping quote" button stays reachable, and the last card can scroll clear of the bar.
 * Aiko's seeded locker has three items ready to ship (local seed data; nothing is paid).
 */
test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
  await page.goto('/dev-login/?realm=customer');
  await page.getByRole('button', { name: /Aiko/ }).click();
  await page.waitForURL(/\/account\//);
}

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const [name, size] of [['desktop 1150×762', { width: 1150, height: 762 }], ['phone 390×844', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport: size });

    for (const count of [1, 2, 3]) {
      test(`with ${count} selected: the button is whole and clickable, and nothing overlaps`, async ({ page }) => {
        await signIn(page);
        await page.goto('/account/locker/');
        const boxes = page.getByTestId('ready-section').getByRole('checkbox');
        await expect(boxes.nth(2)).toBeVisible();
        for (let i = 0; i < count; i++) await boxes.nth(i).check();
        const bar = page.getByTestId('ship-bar');
        await expect(bar).toBeVisible();
        const button = bar.getByRole('button', { name: 'Request shipping quote' });

        const barBox = (await bar.boundingBox())!;
        const btnBox = (await button.boundingBox())!;
        const vh = size.height;
        // The whole button is on screen…
        expect(btnBox.y).toBeGreaterThanOrEqual(0);
        expect(btnBox.y + btnBox.height).toBeLessThanOrEqual(vh);
        expect(btnBox.x + btnBox.width).toBeLessThanOrEqual(size.width);
        // …and the topmost thing at each corner and at its centre is the button itself (nothing floats over it).
        for (const [fx, fy] of [[0.5, 0.5], [0.05, 0.1], [0.95, 0.1], [0.05, 0.9], [0.95, 0.9]] as [number, number][]) {
          const px = btnBox.x + btnBox.width * fx;
          const py = btnBox.y + btnBox.height * fy;
          const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x as number, y as number)?.closest('button')?.textContent ?? '', [px, py]);
          expect(hit, `at ${fx},${fy}`).toContain('Request shipping quote');
        }

        const fab = (await page.getByTestId('whatsapp-button').boundingBox())!;
        expect(overlaps(fab, barBox), 'WhatsApp button must not overlap the selection bar').toBe(false);
        expect(fab.y + fab.height, 'WhatsApp sits above the bar').toBeLessThanOrEqual(barBox.y);
        const tab = page.getByTestId('account-bottom-nav').getByRole('navigation');
        if (size.width < 768) {
          const tabBox = (await tab.boundingBox())!;
          expect(overlaps(tabBox, barBox), 'tab bar must not overlap the selection bar').toBe(false);
          expect(overlaps(tabBox, fab), 'tab bar must not overlap the WhatsApp button').toBe(false);
          expect(tabBox.y, 'order bottom to top: tab bar, selection bar, WhatsApp').toBeGreaterThanOrEqual(barBox.y + barBox.height);
        }
      });
    }

    test('the last card scrolls fully into view above the bar', async ({ page }) => {
      await signIn(page);
      await page.goto('/account/locker/');
      const boxes = page.getByTestId('ready-section').getByRole('checkbox');
      for (let i = 0; i < 3; i++) await boxes.nth(i).check();
      const bar = page.getByTestId('ship-bar');
      await expect(bar).toBeVisible();
      const cards = page.getByRole('main').getByRole('listitem');
      // Scroll to the very bottom, then measure; scroll again on every attempt. Photos and fonts can still be settling after the
      // first scroll (slower on a CI runner), which grows the page and leaves the view a little above the true bottom.
      await expect
        .poll(
          async () => {
            await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            const last = (await cards.last().boundingBox())!;
            const barBox = (await bar.boundingBox())!;
            return Math.round(last.y + last.height - barBox.y);
          },
          { message: 'the last card ends above the bar (px below the bar top, 1 allowed)', timeout: 10_000, intervals: [200, 400, 800] },
        )
        .toBeLessThanOrEqual(1);
      const last = (await cards.last().boundingBox())!;
      const fab = (await page.getByTestId('whatsapp-button').boundingBox())!;
      expect(overlaps(last, fab), 'and the WhatsApp button does not cover it').toBe(false);
    });
  });
}
