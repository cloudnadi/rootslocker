import { isAdminRole, permissionsForRoles, type AdminRole, type Permission } from '@rootslocker/shared';
import { forbidden, unauthorized } from '../lib/errors';
import type { HttpEvent } from '../lib/http';
import { decodeLocalDevToken, localDevAuthEnabled } from './local-dev';

export interface CustomerAuth {
  kind: 'customer';
  userId: string;
  email: string;
}

export interface AdminAuth {
  kind: 'admin';
  userId: string;
  email: string;
  roles: AdminRole[];
  permissions: Set<Permission>;
}

export interface AnonymousAuth {
  kind: 'anonymous';
}

export type AuthContext = CustomerAuth | AdminAuth | AnonymousAuth;

type Claims = Record<string, unknown>;

/**
 * API Gateway HTTP API JWT authorizers pass `cognito:groups` as either an array or a
 * bracketed, space-separated string ("[SUPER_ADMIN FINANCE]"). Normalise both.
 */
export function parseGroups(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string') return raw.replace(/^\[|\]$/g, '').split(/[\s,]+/).filter(Boolean);
  return [];
}

function claimsFromEvent(event: HttpEvent): Claims | undefined {
  if (localDevAuthEnabled()) {
    const header = event.headers?.authorization ?? event.headers?.Authorization;
    return decodeLocalDevToken(header);
  }
  const authorizer = event.requestContext.authorizer;
  // Lambda authorizer (handlers/authorizer.ts): access token verified and checked against Cognito
  // for revocation; its context carries the identity.
  if (authorizer?.lambda?.sub) {
    const c = authorizer.lambda;
    return { sub: c.sub, email: c.email, iss: c.iss, 'cognito:groups': parseGroups(c.groups) };
  }
  return authorizer?.jwt?.claims;
}

/**
 * Signature, expiry, issuer, client and revocation are validated by the API Gateway Lambda authorizer
 * attached to each route (customer routes → customer pool, admin routes → admin pool). Pre-validated JWT claims are still read for compatibility.
 * Here we additionally pin the issuer and token type as defence in depth.
 */
function assertIssuer(claims: Claims, expectedIssuer: string | undefined) {
  if (claims.token_use !== undefined && claims.token_use !== 'id') throw unauthorized('Unexpected token type');
  if (expectedIssuer && claims.iss !== expectedIssuer) throw unauthorized('Token issued by an unexpected identity provider');
}

export async function resolveCustomerAuth(event: HttpEvent): Promise<CustomerAuth> {
  const claims = claimsFromEvent(event);
  if (!claims?.sub) throw unauthorized();
  assertIssuer(claims, process.env.CUSTOMER_POOL_ISSUER);
  // Admin identities must never act through the customer API.
  if (parseGroups(claims['cognito:groups']).some(isAdminRole)) throw forbidden();
  return { kind: 'customer', userId: String(claims.sub), email: String(claims.email ?? '') };
}

export async function resolveAdminAuth(event: HttpEvent): Promise<AdminAuth> {
  const claims = claimsFromEvent(event);
  if (!claims?.sub) throw unauthorized();
  assertIssuer(claims, process.env.ADMIN_POOL_ISSUER);
  const roles = parseGroups(claims['cognito:groups']).filter(isAdminRole);
  if (!roles.length) throw forbidden('Administrator role required');
  return {
    kind: 'admin',
    userId: String(claims.sub),
    email: String(claims.email ?? ''),
    roles,
    permissions: permissionsForRoles(roles),
  };
}

export async function resolveAnonymous(): Promise<AnonymousAuth> {
  return { kind: 'anonymous' };
}

export function requirePermission(auth: AdminAuth, permission: Permission) {
  if (!auth.permissions.has(permission)) throw forbidden(`Missing permission: ${permission}`);
}
