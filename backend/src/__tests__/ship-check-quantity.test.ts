import { describe, expect, it } from 'vitest';
import { customerRouter } from '../api/customer-routes';
import { publicRouter } from '../api/public-routes';
import { resolveAnonymous, resolveCustomerAuth } from '../auth/context';
import type { CaptchaVerifier } from '../integrations/captcha';
import { KeywordHsClassifier, type ClassifyInput } from '../integrations/hs-classifier';
import { createHttpHandler } from '../lib/http';
import { customer, event, testDeps } from './helpers';

/** Counts the calls that cost money or a request to Cloudflare. */
function setup() {
  const calls = { captcha: 0, classifier: 0 };
  const captcha: CaptchaVerifier = { enabled: true, verify: async () => { calls.captcha++; return true; } };
  const keyword = new KeywordHsClassifier();
  const hsClassifier = { name: 'counting', classify: async (i: ClassifyInput) => { calls.classifier++; return keyword.classify(i); } };
  const t = testDeps(undefined, { captcha, hsClassifier });
  const pub = createHttpHandler({ name: 'p', router: publicRouter(() => t.deps), resolveAuth: resolveAnonymous });
  const me = createHttpHandler({ name: 'c', router: customerRouter(() => t.deps), resolveAuth: resolveCustomerAuth });
  return { ...t, calls, pub, me };
}

const BAD = [0, -1, 1.5, 10_001, '2', null, Number.NaN];
let n = 0;
const body = (quantity: unknown) => ({ query: 'green tea', destination: 'JP', quantity, captchaToken: `tok-${++n}` }); // a token works once (BUG-021)
const claims = { sub: 'u1', email: 'u1@example.com', 'cognito:groups': [] as string[] };

async function expectQuantity400(res: { statusCode: number; body: string }) {
  expect(res.statusCode).toBe(400);
  const err = JSON.parse(res.body).error;
  expect(err.code).toBe('BAD_REQUEST');
  expect(err.details).toEqual([expect.objectContaining({ path: 'quantity' })]);
  return err;
}

describe('BUG-013: quantity is absent or a whole number from 1 to 10,000', () => {
  it.each(BAD)('POST /public/ship-check/classify rejects quantity %s with 400 before the captcha or the AI is called', async (q) => {
    const { pub, calls } = setup();
    const err = await expectQuantity400(await pub(event('POST', '/public/ship-check/classify', { body: body(q) })));
    expect(err.details[0].message).toBe(q === 10_001 ? 'The quantity can be at most 10,000' : 'Enter a whole number, 1 or more');
    expect(calls).toEqual({ captcha: 0, classifier: 0 });
  });

  it('POST /public/ship-check/check rejects them too', async () => {
    const { pub } = setup();
    for (const q of BAD) await expectQuantity400(await pub(event('POST', '/public/ship-check/check', { body: { category: 'other', destination: 'JP', quantity: q } })));
  });

  it.each(BAD)('POST /me/ship-check/classify and /check reject quantity %s with 400 and no AI call, even before the destination is known', async (q) => {
    const { me, calls, deps } = setup();
    await customer(deps, 'u1', 'JP', 'JPY');
    // Bad input is reported first (before the destination lookup) and costs nothing.
    await expectQuantity400(await me(event('POST', '/me/ship-check/classify', { body: { query: 'green tea', quantity: q }, claims })));
    await expectQuantity400(await me(event('POST', '/me/ship-check/check', { body: { category: 'other', quantity: q }, claims })));
    expect(calls).toEqual({ captcha: 0, classifier: 0 });
  });

  it('still accepts a blank (absent) quantity and valid whole numbers', async () => {
    const { pub, calls, deps } = setup();
    await customer(deps, 'u1', 'JP', 'JPY');
    for (const q of [undefined, 1, 30, 10_000]) {
      const res = await pub(event('POST', '/public/ship-check/classify', { body: body(q) }));
      expect(res.statusCode, String(q)).toBe(200);
    }
    expect(calls.captcha).toBe(4); // checked once per valid request
  });
});
