import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: { STAGE: 'test', AUTH_MODE: 'local-dev', LOG_LEVEL: 'error' },
    include: ['src/**/*.test.ts'],
  },
});
