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
  /** Cloudflare Turnstile site key (public). Empty = no bot check widget. */
  turnstileSiteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? '',
  /** Google Tag Manager container (public). Empty = no tag manager or analytics. Set per environment in deploy-frontend.sh. */
  gtmId: (process.env.NEXT_PUBLIC_GTM_ID ?? '').trim(),
  /** OpenAI (ChatGPT ads) measurement Pixel id (public). Empty = no Pixel. Set per environment in deploy-frontend.sh. */
  openAiPixelId: (process.env.NEXT_PUBLIC_OPENAI_PIXEL_ID ?? '').trim(),
  /** Pixel `debug` option: logs the Pixel's activity to the browser console. */
  openAiPixelDebug: process.env.NEXT_PUBLIC_OPENAI_PIXEL_DEBUG === 'true',
};

export const isLocalDevAuth = env.authMode === 'local-dev';

if (isLocalDevAuth && !['local', 'test'].includes(env.stage)) {
  throw new Error('NEXT_PUBLIC_AUTH_MODE=local-dev is only allowed for local/test builds');
}
