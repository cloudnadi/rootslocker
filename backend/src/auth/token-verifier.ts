import { createPublicKey, verify as cryptoVerify, type JsonWebKey } from 'node:crypto';

/**
 * Verification of Cognito tokens for the Lambda authorizer (see handlers/authorizer.ts).
 *
 * API Gateway's built-in JWT authorizer only checks signature/issuer/audience/expiry, so a token
 * revoked by sign-out (RevokeToken / GlobalSignOut) keeps working until it expires. ID tokens can't
 * be revoked at all. We therefore require an ACCESS token and ask Cognito (GetUser) whether it is
 * still valid; that call fails with NotAuthorizedException once the token has been revoked.
 */

export class UnauthorizedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'UnauthorizedError';
  }
}

export interface Realm {
  issuer: string;
  clientId: string;
}

export interface VerifiedIdentity {
  sub: string;
  email: string;
  groups: string[];
  issuer: string;
  tokenUse: 'access' | 'id';
}

export interface VerifierDeps {
  /** Fetches `<issuer>/.well-known/jwks.json`. */
  fetchJwks: (issuer: string) => Promise<{ keys: Array<JsonWebKey & { kid?: string }> }>;
  /** Cognito GetUser with an access token; resolves the e-mail, rejects with a Cognito error name when revoked. */
  getUserEmail: (accessToken: string, issuer: string) => Promise<string>;
  now?: () => number;
  /** Also accept (non-revocable) ID tokens. Transition aid only; default off. */
  acceptIdTokens?: boolean;
}

/** Cognito error names that mean "this token is no longer valid" (as opposed to a transient failure). */
const REVOKED_ERRORS = new Set(['NotAuthorizedException', 'UserNotFoundException', 'PasswordResetRequiredException', 'UserNotConfirmedException']);

const b64 = (s: string) => Buffer.from(s, 'base64url');

function parseJwt(token: string) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new UnauthorizedError('Malformed token');
  try {
    return {
      header: JSON.parse(b64(parts[0]!).toString('utf8')) as { alg?: string; kid?: string },
      claims: JSON.parse(b64(parts[1]!).toString('utf8')) as Record<string, unknown>,
      signature: b64(parts[2]!),
      signed: Buffer.from(`${parts[0]}.${parts[1]}`),
    };
  } catch {
    throw new UnauthorizedError('Malformed token');
  }
}

export function bearerToken(header: string | undefined): string {
  const m = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? '');
  if (!m) throw new UnauthorizedError('Missing bearer token');
  return m[1]!;
}

export function createTokenVerifier(deps: VerifierDeps) {
  const now = deps.now ?? (() => Date.now());
  const jwksCache = new Map<string, Array<JsonWebKey & { kid?: string }>>();

  async function signingKey(issuer: string, kid: string | undefined) {
    if (!kid) throw new UnauthorizedError('Token has no key id');
    let keys = jwksCache.get(issuer);
    let jwk = keys?.find((k) => k.kid === kid);
    if (!jwk) {
      // Unknown kid: refresh once (key rotation), then give up.
      keys = (await deps.fetchJwks(issuer)).keys;
      jwksCache.set(issuer, keys);
      jwk = keys.find((k) => k.kid === kid);
    }
    if (!jwk) throw new UnauthorizedError('Unknown signing key');
    return createPublicKey({ key: jwk, format: 'jwk' });
  }

  return async function verifyToken(token: string, realm: Realm): Promise<VerifiedIdentity> {
    const { header, claims, signature, signed } = parseJwt(token);
    if (header.alg !== 'RS256') throw new UnauthorizedError('Unsupported algorithm');

    const key = await signingKey(realm.issuer, header.kid);
    if (!cryptoVerify('RSA-SHA256', signed, key, signature)) throw new UnauthorizedError('Bad signature');

    if (claims.iss !== realm.issuer) throw new UnauthorizedError('Wrong issuer');
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now()) throw new UnauthorizedError('Token expired');
    if (typeof claims.sub !== 'string' || !claims.sub) throw new UnauthorizedError('No subject');

    const groups = Array.isArray(claims['cognito:groups']) ? claims['cognito:groups'].map(String) : [];

    if (claims.token_use === 'access') {
      if (claims.client_id !== realm.clientId) throw new UnauthorizedError('Wrong client');
      let email: string;
      try {
        email = await deps.getUserEmail(token, realm.issuer);
      } catch (err) {
        if (REVOKED_ERRORS.has((err as { name?: string }).name ?? '')) throw new UnauthorizedError('Token revoked');
        throw err; // transient (throttling, outage): fail closed with a 5xx rather than a misleading 401
      }
      return { sub: claims.sub, email, groups, issuer: realm.issuer, tokenUse: 'access' };
    }

    if (claims.token_use === 'id' && deps.acceptIdTokens) {
      if (claims.aud !== realm.clientId) throw new UnauthorizedError('Wrong audience');
      return { sub: claims.sub, email: String(claims.email ?? ''), groups, issuer: realm.issuer, tokenUse: 'id' };
    }

    throw new UnauthorizedError('Unexpected token type');
  };
}
