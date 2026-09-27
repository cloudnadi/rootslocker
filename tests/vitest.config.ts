import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['integration/**/*.test.ts'],
    env: { STAGE: 'test', AUTH_MODE: 'local-dev', LOG_LEVEL: 'error' },
    testTimeout: 30_000,
  },
});
