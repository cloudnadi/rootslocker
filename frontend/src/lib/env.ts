/** Build-time public configuration (NEXT_PUBLIC_* only — never put secrets here). */
export const env = {
  // Safe defaults: a build with missing variables behaves like production, never like local-dev.
  stage: process.env.NEXT_PUBLIC_STAGE ?? 'production',
  authMode: (process.env.NEXT_PUBLIC_AUTH_MODE ?? 'cognito') as 'cognito' | 'local-dev',
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, ''),
  siteUrl: (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
  region: process.env.NEXT_PUBLIC_AWS_REGION ?? 'ap-south-1',
  customerPoolId: process.env.NEXT_PUBLIC_CUSTOMER_POOL_ID ?? '',
  customerClientId: process.env.NEXT_PUBLIC_CUSTOMER_CLIENT_ID ?? '',
  adminPoolId: process.env.NEXT_PUBLIC_ADMIN_POOL_ID ?? '',
  adminClientId: process.env.NEXT_PUBLIC_ADMIN_CLIENT_ID ?? '',
  /** The live destination list as of the build (comma-separated ISO codes), or '' for the shared default. */
  supportedCountries: process.env.NEXT_PUBLIC_SUPPORTED_COUNTRIES ?? '',
};

export const isLocalDevAuth = env.authMode === 'local-dev';

if (isLocalDevAuth && !['local', 'test'].includes(env.stage)) {
  throw new Error('NEXT_PUBLIC_AUTH_MODE=local-dev is only allowed for local/test builds');
}
