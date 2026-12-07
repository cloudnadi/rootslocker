import { expect, type APIRequestContext, type Browser, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Shared helpers for the launch QA scenarios. Everything here talks to the local test stack only:
 * the local API (in-memory data, sample GSTIN, simulated sign-in) and the Razorpay stand-in. No real credentials,
 * payments or production data are used anywhere.
 */
export const API = 'http://localhost:4100';
export const SCREENSHOT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'launch-qa', 'screenshots');

/** "desktop" or "mobile", from the Playwright project name. */
export const viewportName = (info: TestInfo) => info.project.name.replace('launch-', '');

/** A screenshot of the page's final state for the QA report: docs/launch-qa/screenshots/<scenario>-<viewport>.png. */
export async function shot(page: Page, info: TestInfo, scenario: string, label = 'final') {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const name = `${scenario}-${label}-${viewportName(info)}.png`;
  await page.screenshot({ path: join(SCREENSHOT_DIR, name), fullPage: false });
  info.annotations.push({ type: 'screenshot', description: name });
}

/** A unique test e-mail per scenario, viewport and run. */
export const uniqueEmail = (tag: string, info: TestInfo) => `qa.${tag}.${viewportName(info)}.${Date.now()}@example.com`;

/** The local API's mail catcher: the last messages the platform sent (test stack only). */
export async function mailCatcher(request: APIRequestContext) {
  const res = await request.get(`${API}/__local/outbox`);
  expect(res.ok(), 'the local mail catcher answers').toBe(true);
  return (await res.json()) as { to: string; subject: string; text?: string; html?: string }[];
}

/** An administrator for fixtures: the local sign-in accepts an unsigned token that carries the super-admin group. Test stack only. */
const adminToken = () => 'local-dev.' + Buffer.from(JSON.stringify({ sub: 'local-admin-super', email: 'super@rootslocker.local', name: 'Super Admin', token_use: 'id', 'cognito:groups': ['SUPER_ADMIN'] })).toString('base64url');

export async function adminApi<T = unknown>(request: APIRequestContext, method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, data?: unknown): Promise<T> {
  const res = await request.fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${adminToken()}`, 'content-type': 'application/json' }, data });
  expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

export interface Account {
  email: string;
  password: string;
  fullName: string;
  lockerId: string;
}

const PASSWORD = 'Qa-Passw0rd!2026';

/** Addresses by country for the onboarding step (made-up test data). */
const ADDRESS: Record<string, { line1: string; city: string; region: string; postal: string; phone: string }> = {
  JP: { line1: '1-2-3 Test-cho', city: 'Minato-ku', region: 'Tokyo', postal: '106-0032', phone: '+81 90 0000 0000' },
  GB: { line1: '10 Test Street', city: 'London', region: 'England', postal: 'SW1A 1AA', phone: '+44 7700 900000' },
};

export async function fillRegistration(page: Page, o: { email: string; fullName: string; country: 'JP' | 'GB' }) {
  await page.getByLabel('Full name').fill(o.fullName);
  await page.getByLabel('Email', { exact: true }).fill(o.email);
  await page.getByLabel('Country you live in').selectOption(o.country);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Get my free India address' }).click();
}

/** The local verification code is fixed (123456); a real verification e-mail needs staging (see the manual checks). */
export async function verifyEmail(page: Page) {
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible();
  await page.getByLabel('Verification code').fill('123456');
  await page.getByRole('button', { name: 'Verify email' }).click();
  await page.waitForURL(/\/account\/onboarding\//);
}

/** Onboarding: the billing address, then the shipping address, then notification preferences, ending on the dashboard. */
export async function completeOnboarding(page: Page, o: { fullName: string; country: 'JP' | 'GB' }) {
  const a = ADDRESS[o.country]!;
  for (const heading of ['Your billing address', 'Where should we ship your parcels?']) {
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await page.getByLabel('Recipient name').fill(o.fullName);
    await page.getByLabel('Address line 1').fill(a.line1);
    await page.getByLabel('City').fill(a.city);
    await page.getByLabel(/postal code|post code|postcode|zip/i).first().fill(a.postal);
    await page.getByLabel(/^Phone/).fill(a.phone);
    await page.getByRole('button', { name: /^Save/ }).click();
  }
  await page.getByRole('button', { name: 'Go to my dashboard' }).click();
  await page.waitForURL(/\/account\/$/);
}

/** The locker ID on the locker page. */
export async function readLockerId(page: Page) {
  await page.goto('/account/locker/');
  return (await page.getByText(/ROOTS-\d{6,}/).locator('visible=true').first().innerText()).match(/ROOTS-\d{6,}/)![0];
}

/** Registers a brand-new test account through the real sign-up page and completes onboarding. */
export async function registerAccount(page: Page, info: TestInfo, o: { tag: string; country: 'JP' | 'GB'; name?: string }): Promise<Account> {
  const email = uniqueEmail(o.tag, info);
  const fullName = o.name ?? `QA ${o.tag}`;
  await page.goto('/register/');
  await fillRegistration(page, { email, fullName, country: o.country });
  await verifyEmail(page);
  await completeOnboarding(page, { fullName, country: o.country });
  return { email, password: PASSWORD, fullName, lockerId: await readLockerId(page) };
}

/** Opens the mobile menu when the header is collapsed (a no-op on desktop). */
export async function openMenuIfMobile(page: Page) {
  const menu = page.getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) await menu.click();
}

/** Razorpay's checkout.js replaced by a stand-in that "pays" at once and signs the result the way Razorpay does (test key). */
export const FAKE_CHECKOUT = `
window.Razorpay = function (options) {
  this.options = options;
  this.on = function () {};
  this.open = async function () {
    window.__razorpayOptions = options;
    const paymentId = 'pay_QA' + Date.now();
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('e2e_key_secret'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(options.order_id + '|' + paymentId));
    const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
    options.handler({ razorpay_order_id: options.order_id, razorpay_payment_id: paymentId, razorpay_signature: hex });
  };
};`;

/** A fresh browser context with the same viewport and device settings as the running project (for scenarios that share one signed-in browser across steps). */
export function newProjectContext(browser: Browser, info: TestInfo, extra: Parameters<Browser['newContext']>[0] = {}) {
  const u = info.project.use;
  return browser.newContext({ baseURL: u.baseURL, viewport: u.viewport, isMobile: u.isMobile, hasTouch: u.hasTouch, deviceScaleFactor: u.deviceScaleFactor, userAgent: u.userAgent, ...extra });
}
