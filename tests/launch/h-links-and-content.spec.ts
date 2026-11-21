import { expect, test, type Page } from '@playwright/test';
import { SUPPORTED_DESTINATION_CODES, groupDestinations } from '../../shared/src';
import { openMenuIfMobile } from './helpers';

/**
 * H. Link and content checks over every public page (found by crawling from the home page and the sitemap):
 *  - no link answers 4xx/5xx, and every #fragment link points at an element that exists
 *  - nothing styled as a clickable control is unreachable: no pointer-cursor element that is not focusable or clickable, no <a> without
 *    an href, no role="button" that cannot take focus, and visible buttons and links are not covered by something else
 *  - none of the retired phrases from docs/AUDIT_MAP.md is on a public page
 *  - the destination list is the same on Home, Calculator, FAQ, Shipping Policy and Register
 */

/** Phrases retired by the copy edits (AUDIT_MAP.md §4). Matching is case-sensitive on purpose. */
const RETIRED: (string | RegExp)[] = [
  /^Enquire$/m, // the old button and badge label (now "Request a quote"); the ENQUIRE code value is not shown
  'anywhere in the world',
  'Consolidate and repack to save',
  'one of the main ways to save',
  'small daily storage fee',
  'We photograph every item',
  'Photos of every package',
  'Basic external condition check',
  'New hampers are coming soon',
  'No products are available',
  'we will not guess',
  'Select items to ship together',
];
const RETIRED_HREF = ['mailto:support@rootslocker.com']; // contact goes through the Contact page

const SKIP = /^\/(account|admin|dev-login|__)/;
const normalize = (href: string, base: string) => {
  try {
    const u = new URL(href, base);
    return u;
  } catch {
    return undefined;
  }
};

interface Found {
  url: string; // path only, no query or fragment
  links: { href: string; from: string; text: string }[];
  retired: string[];
  controls: string[];
}

/** What one look at the page (menu closed, or the mobile menu open) contributes to the checks. */
async function look(page: Page, checkCovered: boolean) {
  return page.evaluate((covered) => {
    const visible = (el: Element) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    };
    const links = [...document.querySelectorAll('a')].map((a) => ({ href: a.getAttribute('href') ?? '', text: (a.textContent ?? '').trim().slice(0, 60) }));
    const controls: string[] = [];
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''} "${(el.textContent ?? '').trim().slice(0, 40) || el.getAttribute('aria-label') || ''}"`;
    const interactiveSel = 'a[href],button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[tabindex]';
    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const cs = getComputedStyle(el);
      if (el.tagName === 'A' && !el.hasAttribute('href')) controls.push(`link without an href: ${describe(el)}`);
      if (el.getAttribute('role') === 'button' && !['BUTTON', 'A', 'INPUT', 'SUMMARY'].includes(el.tagName) && el.getAttribute('tabindex') === null) controls.push(`role=button that cannot take focus: ${describe(el)}`);
      if (cs.cursor === 'pointer' && !el.closest(interactiveSel)) controls.push(`pointer cursor on something that is not clickable: ${describe(el)}`);
    }
    if (covered) {
      // Buttons and button-styled links must be reachable: the element at their centre is theirs (or inside them), not an overlay.
      for (const el of document.querySelectorAll('a[href].rounded-full, button.rounded-full')) {
        if (!visible(el) || (el as HTMLButtonElement).disabled) continue;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (top && !el.contains(top) && !top.contains(el)) controls.push(`covered by another element: ${describe(el)} under ${describe(top)}`);
      }
      window.scrollTo(0, 0);
    }
    return { links, controls, text: document.body.innerText };
  }, checkCovered);
}

/** Everything one page contributes to the checks. */
async function inspect(page: Page, path: string): Promise<Found> {
  await page.goto(path, { waitUntil: 'load' });
  await page.waitForLoadState('networkidle').catch(() => undefined);
  const main = await look(page, true);
  const all = [main];
  if (await page.getByRole('button', { name: 'Menu' }).isVisible()) {
    await openMenuIfMobile(page); // the collapsed header's links belong to the page too
    all.push(await look(page, false));
  }
  const links = all.flatMap((d) => d.links);
  const text = all.map((d) => d.text).join('\n');
  const retired = [
    ...RETIRED.filter((r) => (typeof r === 'string' ? text.includes(r) : r.test(text))).map((r) => `text: ${r}`),
    ...RETIRED_HREF.filter((h) => links.some((x) => x.href.includes(h))).map((h) => `link: ${h}`),
  ];
  return { url: path, links: links.map((l) => ({ href: l.href, from: path, text: l.text })), retired, controls: [...new Set(all.flatMap((d) => d.controls))] };
}

test('H0. the control check really catches an unreachable button, a link without a destination and a covered button', async ({ page }) => {
  await page.setContent(`<body style="margin:0">
    <span id="fake" style="cursor:pointer;border-radius:9999px;padding:8px 16px;background:#123;color:#fff">Looks like a button</span>
    <a id="nohref" class="x">A link with nowhere to go</a>
    <div role="button" id="rolebutton">Role button, no focus</div>
    <a href="/ok" class="rounded-full" id="covered" style="position:absolute;left:10px;top:200px;width:120px;height:40px;background:#eee">Covered</a>
    <div style="position:absolute;left:0;top:190px;width:300px;height:60px;background:rgba(0,0,0,.2)"></div>
    <button class="rounded-full" id="fine" style="position:absolute;left:10px;top:400px;width:120px;height:40px">Fine</button>
  </body>`);
  const { controls } = await look(page, true);
  const joined = controls.join('\n');
  expect(joined).toContain('pointer cursor on something that is not clickable: span#fake');
  expect(joined).toContain('link without an href');
  expect(joined).toContain('role=button that cannot take focus');
  expect(joined).toContain('covered by another element: a#covered');
  expect(joined).not.toContain('button#fine');
});

const pages: Found[] = [];
const crawled = new Set<string>();

test('H1. crawl every public page, then check its links, controls and wording', async ({ page, request, baseURL }) => {
  test.setTimeout(240_000);
  const base = baseURL!;
  const queue = ['/'];
  // Seed with the sitemap too, so pages nothing links to are still covered
  const sitemap = await (await request.get('/sitemap.xml')).text();
  for (const m of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) queue.push(new URL(m[1]!).pathname);
  while (queue.length) {
    const path = queue.shift()!;
    if (crawled.has(path) || SKIP.test(path)) continue;
    crawled.add(path);
    const found = await inspect(page, path);
    pages.push(found);
    for (const l of found.links) {
      const u = normalize(l.href, base + path);
      if (u && u.origin === base && !SKIP.test(u.pathname) && !/\.(png|jpe?g|svg|ico|pdf|webmanifest|txt|xml)$/i.test(u.pathname)) queue.push(u.pathname);
    }
  }
  expect(pages.length, 'public pages crawled').toBeGreaterThan(30);
  const linkCount = pages.reduce((n, p) => n + p.links.length, 0);
  test.info().annotations.push({ type: 'pages', description: `${pages.length} public pages crawled, ${linkCount} links found` });

  // 1. every internal link answers (once per distinct URL)
  const seen = new Map<string, number>();
  const broken: string[] = [];
  const badHref: string[] = [];
  for (const p of pages) {
    for (const l of p.links) {
      if (!l.href || l.href === '#') { badHref.push(`${p.url}: empty link "${l.text}"`); continue; }
      const u = normalize(l.href, base + p.url);
      if (!u) { badHref.push(`${p.url}: unreadable link ${l.href}`); continue; }
      if (u.protocol === 'mailto:' || u.protocol === 'tel:') { if (!/^(mailto:[^@\s]+@[^@\s]+|tel:\+?[\d\s()-]+)/.test(l.href)) badHref.push(`${p.url}: malformed ${l.href}`); continue; }
      if (u.origin !== base) {
        if (u.protocol !== 'https:') badHref.push(`${p.url}: external link is not https ${l.href}`);
        continue; // external sites are not fetched from the test stack
      }
      if (SKIP.test(u.pathname)) continue;
      const key = u.pathname + u.search;
      if (!seen.has(key)) seen.set(key, (await request.get(key)).status());
      if (seen.get(key)! >= 400) broken.push(`${p.url} → ${l.href} (${seen.get(key)})`);
    }
  }
  expect(badHref, 'unusable links').toEqual([]);
  expect(broken, 'links that answer 4xx/5xx').toEqual([]);

  test.info().annotations.push({ type: 'links', description: `${seen.size} distinct internal URLs requested, none 4xx/5xx` });

  // 2. fragment links land on an element that exists
  const fragments = new Map<string, Set<string>>();
  for (const p of pages) for (const l of p.links) {
    const u = normalize(l.href, base + p.url);
    if (u && u.origin === base && u.hash.length > 1 && !SKIP.test(u.pathname)) (fragments.get(u.pathname) ?? fragments.set(u.pathname, new Set()).get(u.pathname)!).add(decodeURIComponent(u.hash.slice(1)));
  }
  const missing: string[] = [];
  for (const [path, ids] of fragments) {
    await page.goto(path);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    for (const id of ids) if ((await page.locator(`[id="${id}"]`).count()) === 0) missing.push(`${path}#${id}`);
  }
  expect(missing, 'fragment links with no target').toEqual([]);

  // 3. controls
  expect(pages.flatMap((p) => p.controls.map((c) => `${p.url}: ${c}`)), 'things styled or behaving like controls that are not reachable').toEqual([]);

  // 4. retired phrases
  expect(pages.flatMap((p) => p.retired.map((r) => `${p.url}: ${r}`)), 'retired phrases still on public pages').toEqual([]);
});

// ── the destination list ────────────────────────────────────────────────────────────────

// The expected list comes from the shared destinations (the same data every page is built from), never typed here.
const GROUPS = groupDestinations(SUPPORTED_DESTINATION_CODES);
const EU = GROUPS.europe.map((c) => c.name);
const LAUNCH = [...GROUPS.other.map((c) => c.name), 'Europe'].sort();

/** Country names as a set of destinations: all the European countries together read as "Europe". */
function asDestinations(names: string[]): string[] {
  const set = new Set(names);
  const allEu = EU.every((c) => set.has(c));
  const rest = [...set].filter((n) => !(allEu && EU.includes(n)));
  return [...new Set([...rest, ...(allEu ? ['Europe'] : [])])].sort();
}

/** "…to Australia, …, Europe (11 countries: Belgium, …)." → destination names. */
function fromSentence(text: string): string[] {
  const m = /ship (?:from our India hub )?to ([^.]+)\./.exec(text.replace(/\s+/g, ' ').replace(/Europe \(\d+ countries: [^)]*\)/g, 'Europe'));
  expect(m, 'a sentence listing the destinations').toBeTruthy();
  return m![1]!.split(/,\s*|\s+and\s+/).map((s) => s.replace(/^the\s+/i, '').trim()).map((s) => (s === 'UAE' ? 'United Arab Emirates' : s)).filter(Boolean).sort();
}

test.describe('the destination list is the same everywhere', () => {
  test('Home: the destination tiles', async ({ page }) => {
    await page.goto('/');
    const tiles = await page.locator('#destinations li').allInnerTexts();
    const names = tiles.map((t) => t.split('\n').map((x) => x.trim()).filter((x) => x && !/^[A-Z]{2}$/.test(x) && x !== '→')[0]!.replace(/^Europe \(\d+ countries\)$/, 'Europe'));
    expect(asDestinations(names)).toEqual(LAUNCH);
  });
  test('Calculator: the destination country list', async ({ page }) => {
    await page.goto('/shipping-calculator/');
    await expect(page.getByLabel('Destination country').locator('option', { hasText: 'Japan' })).toBeAttached();
    const options = (await page.getByLabel('Destination country').locator('option').allTextContents()).map((o) => o.trim()).filter((o) => !/^Choose/.test(o));
    expect(asDestinations(options)).toEqual(LAUNCH);
  });
  test('FAQ: "Which countries do you ship to?"', async ({ page }) => {
    await page.goto('/faq/#which-countries-do-you-ship-to');
    expect(fromSentence((await page.locator('#which-countries-do-you-ship-to').textContent()) ?? '')).toEqual(LAUNCH);
  });
  test('Shipping Policy: the countries we ship to', async ({ page }) => {
    await page.goto('/legal/shipping-policy/');
    await expect(page.getByRole('main')).toContainText('We ship from our India hub to');
    expect(fromSentence((await page.getByRole('main').textContent()) ?? '')).toEqual(LAUNCH);
  });
  test('Register: the country list', async ({ page }) => {
    await page.goto('/register/');
    const options = (await page.getByLabel('Country you live in').locator('option').allTextContents()).map((o) => o.trim()).filter((o) => !/^Select/.test(o));
    expect(asDestinations(options)).toEqual(LAUNCH);
  });
  test('Can I ship this?: the "Shipping to" list', async ({ page }) => {
    await page.goto('/can-i-ship-this/');
    const options = (await page.getByLabel('Shipping to').locator('option').allTextContents()).map((o) => o.trim()).filter((o) => !/^Choose|^Select/.test(o));
    expect(asDestinations(options)).toEqual(LAUNCH);
  });
  test('Gift hampers: the recipient list (plus India) and the "Shipped abroad" text', async ({ page }) => {
    await page.goto('/gift-hampers/');
    const options = (await page.getByLabel('Recipient country').locator('option').allTextContents()).map((o) => o.trim()).filter((o) => o && !/^Choose/.test(o) && o !== 'India');
    expect(asDestinations(options)).toEqual(LAUNCH);
    expect(fromSentence((await page.getByText('We currently ship to').first().textContent()) ?? '')).toEqual(LAUNCH);
  });
  test('Footer: "We ship to"', async ({ page }) => {
    await page.goto('/');
    const text = (await page.locator('footer').textContent()) ?? '';
    expect(asDestinations(text.replace(/\s+/g, ' ').replace(/Europe \(\d+ countries: [^)]*\)/, 'Europe (x)').match(/We ship to:\s*(.*?)(?:Follow|Payments|Registered|$)/)?.[1]?.split(/,\s*|\s+and\s+/).map((n) => n.replace(/\s*\(x\)/, '').trim()).filter(Boolean) ?? [])).toEqual(LAUNCH);
  });
  test('FAQ structured data says the same as the visible answer', async ({ page }) => {
    await page.goto('/faq/');
    const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
    const faq = ld.map((x) => JSON.parse(x)).find((d) => d['@type'] === 'FAQPage');
    const answer = faq.mainEntity.find((q: { name: string }) => q.name === 'Which countries do you ship to?').acceptedAnswer.text as string;
    expect(fromSentence(answer)).toEqual(LAUNCH);
    expect(answer).toBe(((await page.locator('#which-countries-do-you-ship-to').textContent()) ?? '').replace(/\s+/g, ' ').trim().replace(/^.*?(We currently ship to)/, '$1'));
  });
});
