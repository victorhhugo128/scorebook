import { defineConfig } from 'vitest/config';

/** Tests that open the app in Chrome. They follow the music in real time, so one runs after another. */
export default defineConfig({
  test: {
    include: ['apps/web/e2e/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
