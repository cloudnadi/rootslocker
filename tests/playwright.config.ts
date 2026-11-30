import { defineConfig, devices } from '@playwright/test';

/**
 * E2E runs against the production static export (frontend/out, built with `npm run build:e2e`)
 * and the local API server (in-memory data, local-dev auth). Nothing here touches AWS.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:3100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /(public|calculator|ship-check)\.spec\.ts/ },
    // Launch QA (tests/launch): the seven launch scenarios and the link and content crawl, at the two sizes the launch plan names.
    // Opt-in (about 4 minutes): `npm run test:launch --workspace tests`.
    ...(process.env.LAUNCH_QA ? [
    { name: 'launch-desktop', testDir: './launch', timeout: 60_000, use: { ...devices['Desktop Chrome'], viewport: { width: 1324, height: 900 } } },
    { name: 'launch-mobile', testDir: './launch', timeout: 60_000, use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    ] : []),
  ],
  webServer: [
    {
      command: 'node e2e/fake-razorpay.mjs 4200',
      url: 'http://localhost:4200/health',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npx tsx ../backend/src/local/server.ts',
      url: 'http://localhost:4100/public/health',
      env: {
        // Only India Post is switched on by default; these specs also cover Express, so FedEx is on for the e2e run.
        SEED_CARRIERS_ON: 'INDIA_POST,FEDEX',
        STAGE: 'test', AUTH_MODE: 'local-dev', HS_CLASSIFIER: 'keyword', SHIP_CHECK_IP_LIMIT: '1000', PORT: '4100', WEB_ORIGIN: 'http://localhost:3100', LOCAL_API_URL: 'http://localhost:4100', LOG_LEVEL: 'warn', LOCAL_UPLOAD_DIR: '../backend/.local-data/e2e-uploads',
        // Razorpay test-mode stand-ins: INR and GBP payments use the checkout flow against e2e/fake-razorpay.mjs.
        PAYMENT_PROVIDER: 'RAZORPAY', RAZORPAY_CURRENCIES: 'INR,GBP', RAZORPAY_API_URL: 'http://localhost:4200/v1',
        RAZORPAY_KEY_ID: 'rzp_test_e2e', RAZORPAY_KEY_SECRET: 'e2e_key_secret', RAZORPAY_WEBHOOK_SECRET: 'e2e_webhook_secret',
      },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node e2e/serve-static.mjs ../frontend/out 3100',
      url: 'http://localhost:3100/',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
