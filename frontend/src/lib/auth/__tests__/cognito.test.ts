import { afterEach, describe, expect, it, vi } from 'vitest';
import { CognitoAuthClient } from '../cognito';

/** Unsigned JWT with the given payload — enough for the SDK to decode claims. */
const jwt = (payload: Record<string, unknown>) =>
  ['{"alg":"none"}', JSON.stringify(payload)].map((s) => Buffer.from(s).toString('base64url')).join('.') + '.sig';

/** Fakes the Cognito HTTP API: each operation (X-Amz-Target) returns a scripted response. */
function fakeCognito(handlers: Record<string, (body: Record<string, unknown>) => unknown>) {
  const calls: Array<{ op: string; body: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', async (_url: string, init: { headers: Record<string, string>; body: string }) => {
    const op = init.headers['X-Amz-Target']!.split('.').pop()!;
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ op, body });
    const handler = handlers[op];
    if (!handler) return new Response(JSON.stringify({ __type: 'NotMocked', message: op }), { status: 400 });
    return new Response(JSON.stringify(handler(body)), { status: 200 });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('Cognito first sign-in for staff (new password → authenticator setup)', () => {
  it('asks for authenticator enrolment after the new password, then signs in with the verified code', async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const calls = fakeCognito({
      RespondToAuthChallenge: (b) =>
        b.ChallengeName === 'NEW_PASSWORD_REQUIRED'
          ? { ChallengeName: 'MFA_SETUP', Session: 'after-password', ChallengeParameters: { MFAS_CAN_SETUP: '["SOFTWARE_TOKEN_MFA"]' } }
          : {
              AuthenticationResult: {
                IdToken: jwt({ sub: 'staff-1', email: 'ops@example.com', name: 'Ops', 'cognito:groups': ['OPERATIONS'], exp, iat: exp - 3600 }),
                AccessToken: jwt({ sub: 'staff-1', username: 'staff-1', exp, iat: exp - 3600 }),
                RefreshToken: 'refresh',
              },
            },
      AssociateSoftwareToken: () => ({ SecretCode: 'JBSWY3DPEHPK3PXP', Session: 'associating' }),
      VerifySoftwareToken: () => ({ Status: 'SUCCESS', Session: 'verified' }),
    });

    const client = new CognitoAuthClient('admin', 'ap-south-1_TestPool', 'client-id');
    // Simulate the state after SRP sign-in returned NEW_PASSWORD_REQUIRED for an invited user.
    const user = (client as unknown as { user(e: string): { Session: string } }).user('ops@example.com');
    user.Session = 'invite-session';
    (client as unknown as { pendingUser: unknown }).pendingUser = user;

    const afterPassword = await client.completeNewPassword('N3w-Passw0rd!long');
    expect(afterPassword).toEqual({
      status: 'MFA_SETUP',
      secret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/RootsLocker%20Admin%3Aops%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=RootsLocker%20Admin',
    });

    const signedIn = await client.verifyMfaSetup(' 123456 ');
    expect(signedIn).toMatchObject({ status: 'SIGNED_IN', session: { sub: 'staff-1', email: 'ops@example.com', groups: ['OPERATIONS'] } });
    expect(calls.map((c) => c.op)).toEqual(['RespondToAuthChallenge', 'AssociateSoftwareToken', 'VerifySoftwareToken', 'RespondToAuthChallenge']);
    expect(calls[2]!.body).toMatchObject({ UserCode: '123456', Session: 'associating' });
    expect(calls[3]!.body).toMatchObject({ ChallengeName: 'MFA_SETUP', Session: 'verified' });
  });

  it('surfaces a wrong code as an error so the person can try again', async () => {
    fakeCognito({ AssociateSoftwareToken: () => ({ SecretCode: 'ABC', Session: 's' }) });
    const client = new CognitoAuthClient('admin', 'ap-south-1_TestPool', 'client-id');
    const user = (client as unknown as { user(e: string): { Session: string } }).user('ops@example.com');
    user.Session = 's';
    (client as unknown as { pendingUser: unknown }).pendingUser = user;
    await expect(client.verifyMfaSetup('000000')).rejects.toThrow();
  });
});

describe('Cognito sign-out revokes the refresh token (BUG-001)', () => {
  const exp = () => Math.floor(Date.now() / 1000) + 3600;
  const t = {
    IdToken: jwt({ sub: 'u1', email: 'a@example.com', exp: exp(), iat: exp() - 3600 }),
    // origin_jti is present on access tokens when token revocation is enabled on the app client.
    AccessToken: jwt({ sub: 'u1', username: 'u1', origin_jti: 'o-1', exp: exp(), iat: exp() - 3600 }),
    RefreshToken: 'refresh-token-1',
  };

  /** A client holding a cached, signed-in session (the SDK falls back to in-memory storage under Node). */
  async function signedInClient() {
    const client = new CognitoAuthClient('customer', 'ap-south-1_TestPool', 'client-id');
    const { CognitoUserSession, CognitoIdToken, CognitoAccessToken, CognitoRefreshToken } = await import('amazon-cognito-identity-js');
    const user = (client as unknown as { user(e: string): { cacheTokens(): void; signInUserSession: unknown } }).user('a@example.com');
    user.signInUserSession = new CognitoUserSession({
      IdToken: new CognitoIdToken({ IdToken: t.IdToken }),
      AccessToken: new CognitoAccessToken({ AccessToken: t.AccessToken }),
      RefreshToken: new CognitoRefreshToken({ RefreshToken: t.RefreshToken }),
    });
    user.cacheTokens();
    await expect(client.currentSession()).resolves.not.toBeNull();
    return client;
  }

  it('calls RevokeToken for the refresh token and then clears the local session', async () => {
    const calls = fakeCognito({ RevokeToken: () => ({}) });
    const client = await signedInClient();

    await client.signOut();

    expect(calls.find((c) => c.op === 'RevokeToken')?.body).toMatchObject({ Token: 'refresh-token-1', ClientId: 'client-id' });
    await expect(client.currentSession()).resolves.toBeNull();
  });

  it('still clears the local session when revocation fails (offline / Cognito error)', async () => {
    const calls = fakeCognito({}); // RevokeToken is not mocked → Cognito answers 400
    const client = await signedInClient();

    await expect(client.signOut()).resolves.toBeUndefined();

    expect(calls.some((c) => c.op === 'RevokeToken')).toBe(true);
    await expect(client.currentSession()).resolves.toBeNull();
  });
});
