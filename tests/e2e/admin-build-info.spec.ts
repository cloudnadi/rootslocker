import { expect, test } from '@playwright/test';

// The release, environment and commit sit at the bottom left of the admin sidebar (docs/releases.md).
test('admin sidebar shows the deployed version at the bottom left', async ({ page }) => {
  await page.goto('/dev-login/?realm=admin');
  await page.getByRole('button', { name: /^Super Admin/ }).click();
  const footer = page.getByTestId('admin-build-info');
  // The e2e build has no release tag and runs as stage "test".
  await expect(footer).toHaveText(/dev · test/);
  // Local builds put a 28px "local development mode" banner above the page; once scrolled past it the sidebar sticks to the top.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(28);
  const box = await footer.boundingBox();
  const viewport = page.viewportSize();
  expect(box && viewport).toBeTruthy();
  // Pinned to the bottom of the screen even though the menu is longer than it.
  expect(Math.round(box!.y + box!.height)).toBe(viewport!.height);
  expect(box!.x).toBe(0);
});
