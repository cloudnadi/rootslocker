import { expect, type Page } from '@playwright/test';

/**
 * The admin sidebar groups its links into collapsible sections. Returns the named link, opening its
 * section first when it is collapsed.
 */
export async function adminNavLink(page: Page, name: string, exact = true) {
  const nav = page.getByRole('navigation', { name: 'Admin' }).first();
  await expect(nav).toBeVisible();
  // `has` is matched inside each section, so the inner locator starts from the page, not from the nav.
  const section = nav.locator('> div').filter({ has: page.getByRole('link', { name, exact, includeHidden: true }) });
  if (await section.count()) {
    const toggle = section.getByRole('button');
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  }
  return nav.getByRole('link', { name, exact });
}
