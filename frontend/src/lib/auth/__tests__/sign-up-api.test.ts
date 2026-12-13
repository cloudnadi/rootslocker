import { afterEach, describe, expect, it, vi } from 'vitest';
import { codeErrorMessage } from '../neutral-signup';
import { CognitoAuthClient } from '../cognito';
import { postJson } from '../sign-up-api';

const details = { email: ' Aiko@Example.com ', password: 'Abcdefghij1!', fullName: ' Aiko Tanaka ', country: 'JP', currency: 'JPY' };

afterEach(() => vi.unstubAllGlobals());

describe('BUG-012: customer sign-up goes through the RootsLocker API, never Cognito SignUp', () => {
  function client() {
    const posts: { path: string; body: unknown }[] = [];
    const c = new CognitoAuthClient('customer', 'ap-south-1_test', 'client', async (path, body) => { posts.push({ path, body }); });
    return { c, posts };
  }

  it('signUp and resendCode ask the API for a code, sending only the email', async () => {
    const { c, posts } = client();
    await c.signUp(details);
    await c.resendCode(' aiko@example.com');
    expect(posts).toEqual([
      { path: '/public/sign-up', body: { email: 'aiko@example.com' } },
      { path: '/public/sign-up', body: { email: 'aiko@example.com' } },
    ]);
  });

  it('confirmSignUp sends the code with the password and profile details, which create the account', async () => {
    const { c, posts } = client();
    await c.confirmSignUp(details, ' 123456 ');
    expect(posts).toEqual([{ path: '/public/sign-up/verify', body: { email: 'aiko@example.com', code: '123456', password: 'Abcdefghij1!', fullName: 'Aiko Tanaka', country: 'JP', currency: 'JPY' } }]);
  });

  it('confirmSignUp sends the phone from the registration form, so the new profile keeps it', async () => {
    const { c, posts } = client();
    await c.confirmSignUp({ ...details, phone: ' +81 90 0000 0000 ' }, '123456');
    expect(posts[0].body).toMatchObject({ phone: '+81 90 0000 0000' });
  });

  it('makes no call to Cognito for sign-up', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchSpy);
    await new CognitoAuthClient('customer', 'ap-south-1_test', 'client').signUp(details);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toMatch(/\/public\/sign-up$/);
    expect(init.headers['X-Amz-Target']).toBeUndefined();
  });
});

describe('sign-up API errors read like the old Cognito ones', () => {
  const reply = (status: number, body: unknown) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }));

  it('a wrong or expired code shows the usual message', async () => {
    reply(400, { error: { code: 'CODE_INVALID', message: 'That code is not right or has expired.' } });
    const err = await postJson('/public/sign-up/verify', {}).catch((e: unknown) => e);
    expect((err as { code: string }).code).toBe('CodeMismatchException');
    expect(codeErrorMessage(err)).toMatch(/not right|expired/i);
  });

  it('throttling keeps its message; a weak password shows the password rules', async () => {
    reply(429, {});
    const throttled = await postJson('/public/sign-up', {}).catch((e: unknown) => e);
    expect((throttled as { code: string }).code).toBe('LimitExceededException');
    expect(codeErrorMessage(throttled)).toMatch(/too many/i);
    reply(400, { error: { code: 'PASSWORD_INVALID', message: 'Use at least 12 characters' } });
    const weak = await postJson('/public/sign-up/verify', {}).catch((e: unknown) => e);
    expect((weak as { code: string }).code).toBe('InvalidPasswordException');
    expect(codeErrorMessage(weak)).not.toMatch(/something went wrong/i);
  });
});
