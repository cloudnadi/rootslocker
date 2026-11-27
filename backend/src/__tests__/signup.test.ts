import { describe, expect, it, vi } from 'vitest';
import { AdminCreateUserCommand, AdminDeleteUserCommand, AdminGetUserCommand, AdminSetUserPasswordCommand, InvalidPasswordException, UserNotFoundException } from '@aws-sdk/client-cognito-identity-provider';
import { publicRouter } from '../api/public-routes';
import { resolveAnonymous } from '../auth/context';
import { createDeps } from '../container';
import { MemoryStore } from '../data/memory-store';
import { CognitoCustomerIdentity, MemoryCustomerIdentity, poolIdFromIssuer } from '../integrations/customer-identity';
import { OutboxEmailSender } from '../integrations/email';
import { KeywordHsClassifier } from '../integrations/hs-classifier';
import { OfflineProductPageReader } from '../integrations/product-page';
import { createHttpHandler } from '../lib/http';
import { event } from './helpers';

const PASSWORD = 'Abcdefghij1!';

function setup() {
  const email = new OutboxEmailSender();
  const identity = new MemoryCustomerIdentity();
  const deps = createDeps({
    store: new MemoryStore(), email, identity, clock: { now: () => new Date('2026-11-27T03:00:00.000Z') },
    hsClassifier: new KeywordHsClassifier(), productPages: new OfflineProductPageReader(),
  });
  const api = createHttpHandler({ name: 'p', router: publicRouter(() => deps), resolveAuth: resolveAnonymous });
  let n = 0;
  /** Each call from its own IP unless one is given, so the per-IP limit only bites where a test means it to. */
  const call = async (path: string, body: unknown, ip = `203.0.113.${++n % 250}`) => {
    const e = event('POST', path, { body });
    e.headers = { ...e.headers, 'cloudfront-viewer-address': `${ip}:44321` };
    const res = await api(e);
    return { status: res.statusCode, body: JSON.parse(res.body || '{}') as { error?: { code: string; message: string } } };
  };
  const codeFor = (to: string) => email.outbox.filter((m) => m.to === to).map((m) => /code is (\d{6})/.exec(m.text)?.[1]).filter(Boolean).pop();
  const verify = (over: Record<string, unknown> = {}) => call('/public/sign-up/verify', { email: 'new@example.com', code: '000000', password: PASSWORD, fullName: 'Aiko Tanaka', country: 'JP', currency: 'JPY', ...over });
  return { deps, email, identity, call, codeFor, verify };
}

/** An account that already exists (verified). */
async function withExisting(t: ReturnType<typeof setup>, address = 'taken@example.com') {
  await t.identity.create({ email: address, password: PASSWORD, fullName: 'Owner', country: 'JP', currency: 'JPY' });
}

describe('BUG-012: sign-up never reveals whether an email is registered', () => {
  it('answers a new email and a taken one identically; the new one gets a code, the owner of the taken one a note', async () => {
    const t = setup();
    await withExisting(t);
    const fresh = await t.call('/public/sign-up', { email: 'New@Example.com' });
    const taken = await t.call('/public/sign-up', { email: 'taken@example.com' });
    expect(fresh).toEqual({ status: 202, body: { sent: true } });
    expect(taken).toEqual(fresh);

    expect(t.codeFor('new@example.com')).toMatch(/^\d{6}$/);
    const note = t.email.outbox.find((m) => m.to === 'taken@example.com')!;
    expect(note.text).toMatch(/already have an account/);
    expect(note.text).toContain('/forgot-password/');
    expect(note.text).not.toMatch(/\d{6}/);
  });

  it('creates the account only with the right code: verified email, the chosen password, profile and locker', async () => {
    const t = setup();
    await t.call('/public/sign-up', { email: 'new@example.com' });
    expect(await t.identity.status('new@example.com')).toBe('NONE'); // nothing exists before the code is checked
    const res = await t.verify({ code: t.codeFor('new@example.com') });
    expect(res).toEqual({ status: 201, body: { created: true } });

    const account = t.identity.accounts.get('new@example.com')!;
    expect(account).toMatchObject({ status: 'EXISTS', password: PASSWORD, fullName: 'Aiko Tanaka', country: 'JP', currency: 'JPY' });
    const profile = await t.deps.repos.users.get(account.sub);
    expect(profile).toMatchObject({ email: 'new@example.com', fullName: 'Aiko Tanaka', country: 'JP', preferredCurrency: 'JPY' });
    expect(profile!.lockerId).toBeTruthy();
  });

  it('a wrong code, a used code and any code for a taken email all get the same CODE_INVALID', async () => {
    const t = setup();
    await withExisting(t);
    await t.call('/public/sign-up', { email: 'new@example.com' });
    await t.call('/public/sign-up', { email: 'taken@example.com' });
    const code = t.codeFor('new@example.com')!;

    const wrong = await t.verify({ code: code === '111111' ? '222222' : '111111' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error!.code).toBe('CODE_INVALID');
    expect((await t.verify({ code })).status).toBe(201);
    expect(await t.verify({ code })).toEqual(wrong); // used

    for (const guess of ['000000', '123456', code]) expect(await t.verify({ email: 'taken@example.com', code: guess })).toEqual(wrong);
    expect(t.identity.accounts.get('taken@example.com')!.fullName).toBe('Owner'); // untouched
    expect(await t.verify({ email: 'never-started@example.com', code: '123456' })).toEqual(wrong);
  });

  it('allows 5 wrong codes, then not even the right one', async () => {
    const t = setup();
    await t.call('/public/sign-up', { email: 'new@example.com' });
    const code = t.codeFor('new@example.com')!;
    const other = code === '999999' ? '999998' : '999999';
    for (let i = 0; i < 5; i++) expect((await t.verify({ code: other })).body.error!.code).toBe('CODE_INVALID');
    expect((await t.verify({ code })).body.error!.code).toBe('CODE_INVALID');
    // A new code starts over.
    await t.call('/public/sign-up', { email: 'new@example.com' });
    expect((await t.verify({ code: t.codeFor('new@example.com') })).status).toBe(201);
  });

  it('a code expires after 15 minutes', async () => {
    const t = setup();
    await t.call('/public/sign-up', { email: 'new@example.com' });
    const code = t.codeFor('new@example.com');
    const later = new Date('2026-11-27T03:15:01.000Z');
    (t.deps as { clock: { now: () => Date } }).clock = { now: () => later };
    expect((await t.verify({ code })).body.error!.code).toBe('CODE_INVALID');
  });

  it('a weak password after the right code is refused without using up the code; a bad country creates nothing', async () => {
    const t = setup();
    await t.call('/public/sign-up', { email: 'new@example.com' });
    const code = t.codeFor('new@example.com');
    const weak = await t.verify({ code, password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error!.code).toBe('PASSWORD_INVALID');
    expect((await t.verify({ code, country: 'XX' })).status).toBe(400);
    expect(await t.identity.status('new@example.com')).toBe('NONE');
    expect((await t.verify({ code })).status).toBe(201);
  });

  it('replaces an unverified account left over from the old Cognito sign-up', async () => {
    const t = setup();
    t.identity.accounts.set('old@example.com', { sub: 'old-sub', status: 'UNCONFIRMED', password: 'Oldpassword1!', fullName: 'Old', country: 'JP', currency: 'JPY' });
    await t.call('/public/sign-up', { email: 'old@example.com' });
    expect(t.codeFor('old@example.com')).toMatch(/^\d{6}$/); // treated as new: its owner can finish
    expect((await t.verify({ email: 'old@example.com', code: t.codeFor('old@example.com') })).status).toBe(201);
    expect(t.identity.accounts.get('old@example.com')).toMatchObject({ status: 'EXISTS', password: PASSWORD });
  });

  it('sends at most 3 emails per address per 15 minutes, still answering 202', async () => {
    const t = setup();
    await withExisting(t);
    for (let i = 0; i < 5; i++) {
      expect((await t.call('/public/sign-up', { email: 'new@example.com' })).status).toBe(202);
      expect((await t.call('/public/sign-up', { email: 'taken@example.com' })).status).toBe(202);
    }
    expect(t.email.outbox.filter((m) => m.to === 'new@example.com')).toHaveLength(3);
    expect(t.email.outbox.filter((m) => m.to === 'taken@example.com')).toHaveLength(3);
  });

  it('limits each IP (10 starts per 10 minutes) and refuses a filled honeypot', async () => {
    const t = setup();
    for (let i = 0; i < 10; i++) expect((await t.call('/public/sign-up', { email: `a${i}@example.com` }, '198.51.100.9')).status).toBe(202);
    expect((await t.call('/public/sign-up', { email: 'a10@example.com' }, '198.51.100.9')).status).toBe(429);
    const bot = await t.call('/public/sign-up', { email: 'bot@example.com', website: 'http://spam' });
    expect(bot.status).toBe(400);
    expect(t.email.outbox.some((m) => m.to === 'bot@example.com')).toBe(false);
  });

  it('rejects a malformed email the same way whether or not anything exists', async () => {
    const t = setup();
    expect((await t.call('/public/sign-up', { email: 'not-an-email' })).status).toBe(400);
  });
});

describe('Cognito customer identity', () => {
  const POOL = 'ap-south-1_AbC123';
  function stub(replies: Record<string, (input: Record<string, unknown>) => unknown>) {
    const sent: { name: string; input: Record<string, unknown> }[] = [];
    const send = vi.fn(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      sent.push({ name, input: cmd.input });
      const r = replies[name];
      if (!r) return {};
      return r(cmd.input);
    });
    return { client: { send } as never, sent };
  }
  const notFound = () => { throw new UserNotFoundException({ message: 'User does not exist.', $metadata: {} }); };

  it('maps account states', async () => {
    expect(await new CognitoCustomerIdentity(POOL, stub({ AdminGetUserCommand: notFound }).client).status('a@x.com')).toBe('NONE');
    expect(await new CognitoCustomerIdentity(POOL, stub({ AdminGetUserCommand: () => ({ UserStatus: 'UNCONFIRMED' }) }).client).status('a@x.com')).toBe('UNCONFIRMED');
    for (const s of ['CONFIRMED', 'FORCE_CHANGE_PASSWORD', 'RESET_REQUIRED']) {
      expect(await new CognitoCustomerIdentity(POOL, stub({ AdminGetUserCommand: () => ({ UserStatus: s }) }).client).status('a@x.com')).toBe('EXISTS');
    }
  });

  it('creates a confirmed account with a verified email and a permanent password, sending no Cognito email', async () => {
    const { client, sent } = stub({ AdminGetUserCommand: notFound, AdminCreateUserCommand: () => ({ User: { Attributes: [{ Name: 'sub', Value: 'sub-1' }] } }) });
    const r = await new CognitoCustomerIdentity(POOL, client).create({ email: 'a@x.com', password: PASSWORD, fullName: 'A', country: 'JP', currency: 'JPY' });
    expect(r).toEqual({ sub: 'sub-1' });
    expect(sent.map((s) => s.name)).toEqual([AdminGetUserCommand.name, AdminCreateUserCommand.name, AdminSetUserPasswordCommand.name]);
    const create = sent[1]!.input as { MessageAction: string; UserAttributes: { Name: string; Value: string }[]; UserPoolId: string };
    expect(create.UserPoolId).toBe(POOL);
    expect(create.MessageAction).toBe('SUPPRESS');
    expect(Object.fromEntries(create.UserAttributes.map((a) => [a.Name, a.Value]))).toEqual({ email: 'a@x.com', email_verified: 'true', name: 'A', 'custom:country': 'JP', 'custom:currency': 'JPY' });
    expect(sent[2]!.input).toMatchObject({ Password: PASSWORD, Permanent: true });
  });

  it('deletes an unverified leftover first, and rolls back an account whose password Cognito refuses', async () => {
    const leftover = stub({ AdminGetUserCommand: () => ({ UserStatus: 'UNCONFIRMED' }), AdminCreateUserCommand: () => ({ User: { Attributes: [{ Name: 'sub', Value: 's' }] } }) });
    await new CognitoCustomerIdentity(POOL, leftover.client).create({ email: 'a@x.com', password: PASSWORD, fullName: 'A', country: 'JP', currency: 'JPY' });
    expect(leftover.sent.map((s) => s.name)).toContain(AdminDeleteUserCommand.name);

    const refused = stub({
      AdminGetUserCommand: notFound,
      AdminCreateUserCommand: () => ({ User: { Attributes: [{ Name: 'sub', Value: 's' }] } }),
      AdminSetUserPasswordCommand: () => { throw new InvalidPasswordException({ message: 'Password not long enough', $metadata: {} }); },
    });
    await expect(new CognitoCustomerIdentity(POOL, refused.client).create({ email: 'a@x.com', password: PASSWORD, fullName: 'A', country: 'JP', currency: 'JPY' })).rejects.toThrow(/Password/);
    expect(refused.sent.at(-1)!.name).toBe(AdminDeleteUserCommand.name);
  });

  it('reads the pool id from the issuer URL', () => {
    expect(poolIdFromIssuer('https://cognito-idp.ap-south-1.amazonaws.com/ap-south-1_AbC123')).toBe('ap-south-1_AbC123');
    expect(poolIdFromIssuer(undefined)).toBeUndefined();
    expect(poolIdFromIssuer('https://example.com/')).toBeUndefined();
  });
});
