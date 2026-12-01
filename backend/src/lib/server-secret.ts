/**
 * The server-side secret used to verify that requests came through CloudFront and as the HMAC key for hashed IPs and
 * sign-up codes. Terraform always sets ORIGIN_VERIFY_SECRET on every Lambda. If it were ever missing in AWS, falling back
 * to a fixed value would make those keys public and silently switch the CloudFront check off, so in Lambda this fails
 * closed instead. The fixed fallback is only for local development and tests.
 */
const LOCAL_FALLBACK = 'local-dev-only';

const inLambda = () => !!process.env.AWS_LAMBDA_FUNCTION_NAME;

export function serverSecret(): string {
  const value = process.env.ORIGIN_VERIFY_SECRET;
  if (value) return value;
  if (inLambda()) throw new Error('ORIGIN_VERIFY_SECRET is not set: refusing to use the local fallback in AWS');
  return LOCAL_FALLBACK;
}

/** The secret the CloudFront origin check compares against; undefined only outside AWS (local), where the check is off. */
export function originVerifySecret(): string | undefined {
  const value = process.env.ORIGIN_VERIFY_SECRET;
  if (value) return value;
  if (inLambda()) throw new Error('ORIGIN_VERIFY_SECRET is not set: refusing to accept requests without the CloudFront check');
  return undefined;
}
