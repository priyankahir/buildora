import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setup-env.ts'],
    globalSetup: ['./src/test/global-setup.ts'],
    // Integration tests share one test database; run files sequentially to keep
    // them deterministic until per-file schemas arrive in Phase 2.
    fileParallelism: false,
    testTimeout: 15_000,
  },
});
