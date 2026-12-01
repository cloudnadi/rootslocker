import { afterEach, describe, expect, it } from 'vitest';
import { assertFromCloudFront } from '../lib/http';
import { serverSecret } from '../lib/server-secret';

const saved = { secret: process.env.ORIGIN_VERIFY_SECRET, fn: process.env.AWS_LAMBDA_FUNCTION_NAME };
afterEach(() => {
  if (saved.secret === undefined) delete process.env.ORIGIN_VERIFY_SECRET;
  else process.env.ORIGIN_VERIFY_SECRET = saved.secret;
  if (saved.fn === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  else process.env.AWS_LAMBDA_FUNCTION_NAME = saved.fn;
});

describe('server secret (ORIGIN_VERIFY_SECRET)', () => {
  it('in AWS Lambda, a missing secret fails closed: no public fallback key, no request without the CloudFront check', () => {
    delete process.env.ORIGIN_VERIFY_SECRET;
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'rootslocker-staging-api';
    expect(() => serverSecret()).toThrow(/ORIGIN_VERIFY_SECRET is not set/);
    expect(() => assertFromCloudFront({})).toThrow(/ORIGIN_VERIFY_SECRET is not set/);
  });

  it('when set, it is used and requests without the matching header are refused', () => {
    process.env.ORIGIN_VERIFY_SECRET = 's3cr3t-value';
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'rootslocker-staging-api';
    expect(serverSecret()).toBe('s3cr3t-value');
    expect(() => assertFromCloudFront({ 'x-origin-verify': 'wrong-value!' })).toThrow(/Direct access/);
    expect(() => assertFromCloudFront({ 'x-origin-verify': 's3cr3t-value' })).not.toThrow();
  });

  it('locally (not in Lambda) the fixed development key is used and the CloudFront check is off', () => {
    delete process.env.ORIGIN_VERIFY_SECRET;
    delete process.env.AWS_LAMBDA_FUNCTION_NAME;
    expect(serverSecret()).toBe('local-dev-only');
    expect(() => assertFromCloudFront({})).not.toThrow();
  });
});
