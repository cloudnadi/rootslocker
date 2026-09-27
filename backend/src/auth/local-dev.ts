/**
 * ============================================================================
 *  LOCAL DEVELOPMENT AUTHENTICATION — NEVER ENABLED IN DEPLOYED ENVIRONMENTS
 * ============================================================================
 * When AUTH_MODE=local-dev the API accepts unsigned tokens of the form
 *   Bearer local-dev.<base64url(JSON claims)>
 * so the platform can be exercised without a Cognito user pool.
 *
 * Guard rails:
 *  - Refuses to activate unless STAGE is "local" or "test".
 *  - Terraform never sets AUTH_MODE; Lambda handlers call `assertNoLocalDevAuthInCloud()`
 *    at cold start and crash if the variable is present.
 */
const ALLOWED_STAGES = new Set(['local', 'test']);

export function localDevAuthEnabled(): boolean {
  if (process.env.AUTH_MODE !== 'local-dev') return false;
  if (!ALLOWED_STAGES.has(process.env.STAGE ?? '')) {
    throw new Error('AUTH_MODE=local-dev is only permitted when STAGE is local or test');
  }
  return true;
}

export function assertNoLocalDevAuthInCloud() {
  if (process.env.AWS_LAMBDA_FUNCTION_NAME && process.env.AUTH_MODE) {
    throw new Error('AUTH_MODE must not be set in AWS Lambda');
  }
}

export function encodeLocalDevToken(claims: Record<string, unknown>): string {
  return 'local-dev.' + Buffer.from(JSON.stringify(claims)).toString('base64url');
}

export function decodeLocalDevToken(header: string | undefined): Record<string, unknown> | undefined {
  if (!header?.startsWith('Bearer local-dev.')) return undefined;
  try {
    return JSON.parse(Buffer.from(header.slice('Bearer local-dev.'.length), 'base64url').toString('utf8'));
  } catch {
    return undefined;
  }
}
