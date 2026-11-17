import { generateKeyPairSync, sign, type JsonWebKey } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { bearerToken, createTokenVerifier, UnauthorizedError } from '../auth/token-verifier';
import { resolveCustomerAuth } from '../auth/context';
import { event } from './helpers';

const issuer = 'https://cognito-idp.ap-south-1.amazonaws.com/ap-south-1_Test';
const realm = { issuer, clientId: 'client-1' };
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...(publicKey.export({ format: 'jwk' }) as JsonWebKey), kid: 'k1' };
const NOW = 1_800_000_000_000;

function jwt(claims: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', kid: 'k1' }) {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const signed = `${enc(header)}.${enc(claims)}`;
  return `${signed}.${sign('RSA-SHA256', Buffer.from(signed), privateKey).toString('base64url')}`;
}
const access = (over: Record<string, unknown> = {}) =>
  jwt({ sub: 'u1', iss: issuer, token_use: 'access', client_id: 'client-1', exp: NOW / 1000 + 600, 'cognito:groups': ['G'], ...over });
const idToken = (over: Record<string, unknown> = {}) =>
  jwt({ sub: 'u1', iss: issuer, token_use: 'id', aud: 'client-1', email: 'a@example.com', exp: NOW / 1000 + 600, ...over });

function verifier(opts: { revoked?: boolean; acceptIdTokens?: boolean; getUserError?: Error } = {}) {
  const getUserEmail = vi.fn(async () => {
    if (opts.getUserError) throw opts.getUserError;
    if (opts.revoked) throw Object.assign(new Error('Access Token has been revoked'), { name: 'NotAuthorizedException' });
    return 'a@example.com';
  });
  const fetchJwks = vi.fn(async () => ({ keys: [jwk] }));
  return { verify: createTokenVerifier({ fetchJwks, getUserEmail, now: () => NOW, acceptIdTokens: opts.acceptIdTokens }), getUserEmail, fetchJwks };
}

describe('Lambda authorizer token verification', () => {
  it('accepts a valid access token and takes the e-mail from Cognito GetUser', async () => {
    const { verify, getUserEmail } = verifier();
    await expect(verify(access(), realm)).resolves.toEqual({ sub: 'u1', email: 'a@example.com', groups: ['G'], issuer, tokenUse: 'access' });
    expect(getUserEmail).toHaveBeenCalledOnce();
  });

  it('rejects an access token that Cognito reports as revoked (signed out)', async () => {
    await expect(verifier({ revoked: true }).verify(access(), realm)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('does not turn a transient Cognito failure into a 401', async () => {
    const err = Object.assign(new Error('slow down'), { name: 'TooManyRequestsException' });
    await expect(verifier({ getUserError: err }).verify(access(), realm)).rejects.toBe(err);
  });

  it('rejects ID tokens by default, because they cannot be revoked', async () => {
    await expect(verifier().verify(idToken(), realm)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('accepts ID tokens only when the transition flag is on', async () => {
    const { verify, getUserEmail } = verifier({ acceptIdTokens: true });
    await expect(verify(idToken(), realm)).resolves.toMatchObject({ sub: 'u1', email: 'a@example.com', tokenUse: 'id' });
    expect(getUserEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', access({ exp: NOW / 1000 - 1 })],
    ['wrong issuer', access({ iss: 'https://evil.example.com' })],
    ['wrong client', access({ client_id: 'other' })],
    ['bad signature', access().slice(0, -4) + 'AAAA'],
    ['alg none', jwt({ sub: 'u1' }, { alg: 'none', kid: 'k1' })],
    ['unknown key id', jwt({ sub: 'u1' }, { alg: 'RS256', kid: 'nope' })],
    ['garbage', 'not-a-jwt'],
  ])('rejects %s', async (_name, token) => {
    await expect(verifier().verify(token, realm)).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('caches the JWKS between calls', async () => {
    const { verify, fetchJwks } = verifier();
    await verify(access(), realm);
    await verify(access(), realm);
    expect(fetchJwks).toHaveBeenCalledTimes(1);
  });

  it('parses the Authorization header', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(() => bearerToken(undefined)).toThrow(UnauthorizedError);
    expect(() => bearerToken('Basic xyz')).toThrow(UnauthorizedError);
  });
});

describe('API auth context from the Lambda authorizer', () => {
  it('builds the customer identity from the authorizer context', async () => {
    vi.stubEnv('AUTH_MODE', ''); // the suite runs with local-dev auth; this exercises the deployed path
    const e = event('GET', '/me');
    e.requestContext.authorizer = { lambda: { sub: 'u1', email: 'a@example.com', groups: '', iss: issuer, tokenUse: 'access' } };
    try {
      await expect(resolveCustomerAuth(e)).resolves.toEqual({ kind: 'customer', userId: 'u1', email: 'a@example.com' });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
