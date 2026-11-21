import { CognitoIdentityProviderClient, GetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { bearerToken, createTokenVerifier, type Realm } from '../auth/token-verifier';

/**
 * API Gateway HTTP API Lambda authorizer (payload v2, simple responses) for /me, /auth and /admin.
 * Replaces the built-in JWT authorizers so a signed-out (revoked) token is rejected immediately,
 * subject to the route's authorizer result cache TTL (the maximum revocation lag).
 *
 * Throwing "Unauthorized" makes API Gateway answer 401.
 */

interface AuthorizerEvent {
  routeKey?: string;
  rawPath?: string;
  headers?: Record<string, string | undefined>;
}

const regionOf = (issuer: string) => /cognito-idp\.([a-z0-9-]+)\.amazonaws\.com/.exec(issuer)?.[1];
const clients = new Map<string, CognitoIdentityProviderClient>();

const verifyToken = createTokenVerifier({
  acceptIdTokens: process.env.ACCEPT_ID_TOKENS === 'true',
  fetchJwks: async (issuer) => {
    const res = await fetch(`${issuer}/.well-known/jwks.json`);
    if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
    return (await res.json()) as { keys: never[] };
  },
  getUserEmail: async (accessToken, issuer) => {
    const region = regionOf(issuer);
    let client = clients.get(issuer);
    if (!client) clients.set(issuer, (client = new CognitoIdentityProviderClient({ region })));
    const out = await client.send(new GetUserCommand({ AccessToken: accessToken }));
    return out.UserAttributes?.find((a) => a.Name === 'email')?.Value ?? '';
  },
});

function realmFor(event: AuthorizerEvent): Realm {
  const path = event.rawPath ?? event.routeKey?.split(' ')[1] ?? '';
  const admin = path === '/admin' || path.startsWith('/admin/');
  const issuer = admin ? process.env.ADMIN_POOL_ISSUER : process.env.CUSTOMER_POOL_ISSUER;
  const clientId = admin ? process.env.ADMIN_CLIENT_ID : process.env.CUSTOMER_CLIENT_ID;
  if (!issuer || !clientId) throw new Error('Authorizer is not configured');
  return { issuer, clientId };
}

export async function handler(event: AuthorizerEvent) {
  const headers = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  let identity;
  try {
    identity = await verifyToken(bearerToken(headers.authorization), realmFor(event));
  } catch (err) {
    if ((err as Error).name === 'UnauthorizedError') throw new Error('Unauthorized', { cause: err }); // API Gateway reads the message only
    throw err;
  }
  return {
    isAuthorized: true,
    // Values must be strings/numbers/booleans. Read back by auth/context.ts.
    context: { sub: identity.sub, email: identity.email, groups: identity.groups.join(' '), iss: identity.issuer, tokenUse: identity.tokenUse },
  };
}
