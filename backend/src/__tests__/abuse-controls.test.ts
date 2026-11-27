import { describe, expect, it, vi } from 'vitest';
import { publicRouter } from '../api/public-routes';
import { resolveAnonymous } from '../auth/context';
import { buildCaptcha, createDeps } from '../container';
import { MemoryStore } from '../data/memory-store';
import { DisabledCaptcha, TurnstileCaptcha, captchaFailsClosed, turnstileAllowedHostnames, turnstileSecretLoader, type CaptchaVerifier } from '../integrations/captcha';
import { OutboxEmailSender } from '../integrations/email';
import { KeywordHsClassifier } from '../integrations/hs-classifier';
import { OfflineProductPageReader } from '../integrations/product-page';
import { createHttpHandler } from '../lib/http';
import { event } from './helpers';

function setup(captcha?: CaptchaVerifier) {
  const email = new OutboxEmailSender();
  const deps = createDeps({
    store: new MemoryStore(), email, clock: { now: () => new Date('2026-09-01T09:00:00.000Z') },
    hsClassifier: new KeywordHsClassifier(), productPages: new OfflineProductPageReader(), ...(captcha ? { captcha } : {}),
  });
  const api = createHttpHandler({ name: 'p', router: publicRouter(() => deps), resolveAuth: resolveAnonymous });
  /** A request that reached the API through CloudFront from `ip`. */
  const call = (method: string, path: string, body: unknown, ip = '203.0.113.7') => {
    const e = event(method, path, { body });
    e.headers = { ...e.headers, 'cloudfront-viewer-address': `${ip}:44321` };
    return api(e);
  };
  return { call, email };
}

const contact = (over: Record<string, unknown> = {}) => ({ name: 'A', email: 'a@example.com', subject: 'Hi', message: 'Hello', ...over });
const quote = () => ({
  name: 'A', email: 'a@example.com', destinationCountry: 'JP', destinationPostcode: '150-0001', actualWeightKg: 2, dimensionsCm: { lengthCm: 20, widthCm: 20, heightCm: 20 },
  contents: 'CLOTHING_TEXTILES', contentsDescription: 'Two cotton sarees', service: 'COMPARE', consent: true,
});

describe('BUG-002: per-IP limits on the public forms', () => {
  it('accepts 5 contact messages in 5 minutes and rejects the 6th with 429 and a clear message', async () => {
    const { call, email } = setup();
    for (let i = 0; i < 5; i++) expect((await call('POST', '/public/contact', contact())).statusCode).toBe(201);
    const sent = email.outbox.length;
    const sixth = await call('POST', '/public/contact', contact());
    expect(sixth.statusCode).toBe(429);
    expect(JSON.parse(sixth.body).error).toMatchObject({ code: 'RATE_LIMITED', message: expect.stringContaining('Too many requests') });
    expect(email.outbox.length).toBe(sent); // no acknowledgement e-mail for a throttled request
  });

  it('limits per IP: another visitor is unaffected', async () => {
    const { call } = setup();
    for (let i = 0; i < 6; i++) await call('POST', '/public/contact', contact(), '203.0.113.7');
    expect((await call('POST', '/public/contact', contact(), '198.51.100.9')).statusCode).toBe(201);
  });

  it('limits quote requests the same way', async () => {
    const { call } = setup();
    for (let i = 0; i < 5; i++) { const r = await call('POST', '/public/quote-requests', quote()); expect(r.statusCode, r.body).toBe(201); }
    expect((await call('POST', '/public/quote-requests', quote())).statusCode).toBe(429);
  });

  it('throttles a burst of 40 classifier calls, while a few checks a minute are fine', async () => {
    const { call } = setup();
    const codes: number[] = [];
    for (let i = 0; i < 40; i++) codes.push((await call('POST', '/public/ship-check/classify', { query: `green tea ${i}`, destination: 'JP' })).statusCode);
    expect(codes.slice(0, 20).every((c) => c === 200)).toBe(true);
    expect(codes.slice(20).every((c) => c === 429)).toBe(true);
  });

  it('rejects a filled honeypot without sending anything', async () => {
    const { call, email } = setup();
    const res = await call('POST', '/public/contact', contact({ website: 'http://spam.example' }));
    expect(res.statusCode).toBe(400);
    expect(email.outbox.length).toBe(0);
  });
});

describe('BUG-002: bot check (Turnstile) on public forms', () => {
  const fake = (valid: string): CaptchaVerifier => ({ enabled: true, verify: async (t) => t === valid });

  it('rejects missing and invalid tokens on contact, quote requests and the classifier', async () => {
    const { call, email } = setup(fake('good'));
    for (const [path, body] of [['/public/contact', contact()], ['/public/quote-requests', quote()], ['/public/ship-check/classify', { query: 'tea', destination: 'JP' }]] as const) {
      const missing = await call('POST', path, body);
      expect(missing.statusCode, path).toBe(400);
      expect(JSON.parse(missing.body).error.code).toBe('CAPTCHA_FAILED');
      expect((await call('POST', path, { ...body, captchaToken: 'bad' })).statusCode, path).toBe(400);
    }
    expect(email.outbox.length).toBe(0);
  });

  it('accepts a valid token (one per submission)', async () => {
    const { call } = setup({ enabled: true, verify: async (t) => t?.startsWith('good') ?? false });
    expect((await call('POST', '/public/contact', contact({ captchaToken: 'good-1' }))).statusCode).toBe(201);
    expect((await call('POST', '/public/ship-check/classify', { query: 'green tea', destination: 'JP', captchaToken: 'good-2' })).statusCode).toBe(200);
  });

  it('answers 503 (not 200) when the provider cannot be reached', async () => {
    const { call } = setup({ enabled: true, verify: async () => { throw new Error('down'); } });
    expect((await call('POST', '/public/contact', contact({ captchaToken: 'x' }))).statusCode).toBe(503);
  });

  it('is not enforced while no secret is configured (local dev / before keys exist)', async () => {
    const { call } = setup();
    expect((await call('POST', '/public/contact', contact())).statusCode).toBe(201);
  });

  it('BUG-021: refuses a token that was already used, even if the provider would accept it again', async () => {
    const { call, email } = setup({ enabled: true, verify: async (t) => t === 'good' });
    expect((await call('POST', '/public/contact', contact({ captchaToken: 'good' }))).statusCode).toBe(201);
    const replay = await call('POST', '/public/contact', contact({ captchaToken: 'good' }));
    expect(replay.statusCode).toBe(400);
    expect(JSON.parse(replay.body).error.code).toBe('CAPTCHA_FAILED');
    // A replay with a malformed body is refused by the bot check, before validation (was BAD_REQUEST on staging).
    const malformed = await call('POST', '/public/contact', { captchaToken: 'good', message: '' });
    expect(JSON.parse(malformed.body).error.code).toBe('CAPTCHA_FAILED');
    // ...and on another form.
    expect(JSON.parse((await call('POST', '/public/quote-requests', { ...quote(), captchaToken: 'good' })).body).error.code).toBe('CAPTCHA_FAILED');
    expect(email.outbox.length).toBe(1);
  });

  it('BUG-021: on staging/production an unconfigured secret blocks the forms with 503', async () => {
    const stg = buildCaptcha({ STAGE: 'staging', TURNSTILE_SECRET_KEY: 'PLACEHOLDER-secret', APP_URL: 'https://stg.rootslocker.com' } as NodeJS.ProcessEnv);
    const { call, email } = setup(stg);
    const res = await call('POST', '/public/contact', contact({ captchaToken: 'anything' }));
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body).error.code).toBe('CAPTCHA_UNAVAILABLE');
    expect(email.outbox.length).toBe(0);
  });
});

describe('BUG-021: captcha wiring per stage', () => {
  it('fails closed only on staging and production', () => {
    expect(captchaFailsClosed({ STAGE: 'staging' } as NodeJS.ProcessEnv)).toBe(true);
    expect(captchaFailsClosed({ STAGE: 'production' } as NodeJS.ProcessEnv)).toBe(true);
    expect(captchaFailsClosed({ STAGE: 'local' } as NodeJS.ProcessEnv)).toBe(false);
    expect(captchaFailsClosed({ STAGE: 'test' } as NodeJS.ProcessEnv)).toBe(false);
  });

  it('keeps the check off locally without a secret, but never on staging/production', async () => {
    expect(buildCaptcha({ STAGE: 'local' } as NodeJS.ProcessEnv)).toBeInstanceOf(DisabledCaptcha);
    const prod = buildCaptcha({ STAGE: 'production', APP_URL: 'https://rootslocker.com' } as NodeJS.ProcessEnv);
    expect(prod.enabled).toBe(true);
    await expect(prod.verify('tok', undefined, 'contact')).rejects.toThrow(); // no secret variable at all: blocked
  });

  it('a local PLACEHOLDER secret still lets submissions through', async () => {
    const local = buildCaptcha({ STAGE: 'local', TURNSTILE_SECRET_KEY: 'PLACEHOLDER-secret' } as NodeJS.ProcessEnv);
    await expect(local.verify('tok')).resolves.toBe(true);
  });
});

describe('Turnstile verifier', () => {
  const secret = async () => 'real-secret-value';
  const reply = (json: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(json), { status }));

  it('posts the secret, token and IP to siteverify', async () => {
    const f = reply({ success: true });
    await expect(new TurnstileCaptcha(secret, f as unknown as typeof fetch).verify('tok', '203.0.113.7')).resolves.toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, { body: URLSearchParams }];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(Object.fromEntries(init.body)).toEqual({ secret: 'real-secret-value', response: 'tok', remoteip: '203.0.113.7' });
  });

  it('fails on success:false, on no token, and does not call the provider without a token', async () => {
    const f = reply({ success: false });
    const c = new TurnstileCaptcha(secret, f as unknown as typeof fetch);
    await expect(c.verify('tok')).resolves.toBe(false);
    await expect(c.verify(undefined)).resolves.toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('throws (so the route answers 503) when siteverify is down', async () => {
    await expect(new TurnstileCaptcha(secret, reply({}, 500) as unknown as typeof fetch).verify('tok')).rejects.toThrow();
  });

  it('accepts a token only for the expected action and from an allowed hostname (fail closed)', async () => {
    const hosts = ['stg.rootslocker.com'];
    const ok = new TurnstileCaptcha(secret, reply({ success: true, action: 'contact', hostname: 'stg.rootslocker.com' }) as unknown as typeof fetch, hosts);
    await expect(ok.verify('tok', undefined, 'contact')).resolves.toBe(true);
    await expect(ok.verify('tok', undefined, 'ship_check')).resolves.toBe(false); // a contact-form token spent on the checker
    const otherSite = new TurnstileCaptcha(secret, reply({ success: true, action: 'contact', hostname: 'evil.example' }) as unknown as typeof fetch, hosts);
    await expect(otherSite.verify('tok', undefined, 'contact')).resolves.toBe(false);
    const noHost = new TurnstileCaptcha(secret, reply({ success: true, action: 'contact' }) as unknown as typeof fetch, hosts);
    await expect(noHost.verify('tok', undefined, 'contact')).resolves.toBe(false);
    await expect(ok.verify('x'.repeat(2049), undefined, 'contact')).resolves.toBe(false); // oversized: never sent
  });

  it('allows the site\'s own hostname, from APP_URL or an explicit list; production never allows localhost', () => {
    expect(turnstileAllowedHostnames({ APP_URL: 'https://stg.rootslocker.com', STAGE: 'staging' } as NodeJS.ProcessEnv)).toEqual(['stg.rootslocker.com']);
    expect(turnstileAllowedHostnames({ TURNSTILE_ALLOWED_HOSTNAMES: 'rootslocker.com, www.rootslocker.com', APP_URL: 'https://x.test' } as NodeJS.ProcessEnv)).toEqual(['rootslocker.com', 'www.rootslocker.com']);
    expect(turnstileAllowedHostnames({ TURNSTILE_ALLOWED_HOSTNAMES: 'rootslocker.com,localhost,127.0.0.1', STAGE: 'production' } as NodeJS.ProcessEnv)).toEqual(['rootslocker.com']);
    expect(turnstileAllowedHostnames({ APP_URL: 'http://localhost:3000', STAGE: 'local' } as NodeJS.ProcessEnv)).toEqual(['localhost']);
  });

  it('treats the PLACEHOLDER secret as not configured', async () => {
    expect(turnstileSecretLoader({ TURNSTILE_SECRET_KEY: 'PLACEHOLDER-secret' } as NodeJS.ProcessEnv)).toBeDefined();
    await expect(turnstileSecretLoader({ TURNSTILE_SECRET_KEY: 'PLACEHOLDER-secret' } as NodeJS.ProcessEnv)!()).resolves.toBeNull();
  });
});
