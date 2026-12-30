import { defineConfig, devices } from '@playwright/test';
import {
  API_PORT,
  MAIL_DIR_FROM_BACKEND,
  STORAGE_DIR_FROM_BACKEND,
  WEB_ORIGIN,
  WEB_PORT,
} from './support/env.js';

/**
 * End-to-end tests: a real API (port 4100, database buildora_test, emails written as .eml
 * files) behind a production build of the web app (port 3100, its own `.next-e2e` folder),
 * driven by Chrome. They run beside `yarn dev` (ports 3000/4000) without touching it.
 *
 * Both servers start fresh on every run: the API keeps its real rate limits in memory.
 * Set E2E_SKIP_BUILD=1 to reuse the last web build while iterating on tests only.
 */
const webCommand = [
  process.env['E2E_SKIP_BUILD'] ? null : 'yarn workspace @buildora/frontend exec next build',
  `yarn workspace @buildora/frontend exec next start --port ${WEB_PORT}`,
]
  .filter(Boolean)
  .join(' && ');

export default defineConfig({
  testDir: './tests',
  globalSetup: './support/global-setup.ts',
  // One flow builds on the previous step's data; keep runs deterministic.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  retries: process.env['CI'] ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: WEB_ORIGIN,
    // Locally: the installed Chrome (no browser download). CI installs Playwright's Chromium.
    ...(process.env['CI']
      ? devices['Desktop Chrome']
      : { ...devices['Desktop Chrome'], channel: 'chrome' }),
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
  },
  webServer: [
    {
      name: 'api',
      command: 'yarn workspace @buildora/backend exec tsx src/server.ts',
      url: `http://localhost:${API_PORT}/api/v1/health/live`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        NODE_ENV: 'test',
        PORT: String(API_PORT),
        APP_ORIGIN: WEB_ORIGIN,
        LOG_LEVEL: 'warn',
        LOG_PRETTY: 'false',
        EMAIL_TRANSPORT: 'file',
        EMAIL_FILE_DIR: MAIL_DIR_FROM_BACKEND,
        STORAGE_DRIVER: 'local',
        STORAGE_LOCAL_DIR: STORAGE_DIR_FROM_BACKEND,
        // In-memory rate limits that start fresh with this server (never shared Redis counters).
        REDIS_URL: '',
      },
    },
    {
      name: 'web',
      command: webCommand,
      url: `${WEB_ORIGIN}/login`,
      reuseExistingServer: false,
      timeout: 360_000,
      stdout: 'ignore',
      stderr: 'pipe',
      env: {
        NEXT_DIST_DIR: '.next-e2e',
        API_INTERNAL_URL: `http://localhost:${API_PORT}`,
        NEXT_TELEMETRY_DISABLED: '1',
      },
    },
  ],
});
