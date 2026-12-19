import { defineConfig, devices } from '@playwright/test';

import { E2E_DIR, E2E_ORIGIN, E2E_PORT, e2eEnv } from './support/env';

// Web end-to-end suite. Runs against a production build served with the
// isolated e2e environment (own SQLite file + port). See e2e/README.md.
export default defineConfig({
  testDir: './specs',
  outputDir: `../${E2E_DIR}/results`,
  globalSetup: './support/global-setup.ts',
  fullyParallel: false,
  // One worker by default: the server and the seed processes share one SQLite
  // file, and parallel writers hit SQLITE_BUSY (false failures). Full suite
  // takes ~8 min serially; E2E_WORKERS=2+ is faster but flaky.
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: `../${E2E_DIR}/report`, open: 'never' }],
    ['json', { outputFile: `../${E2E_DIR}/results.json` }],
  ],
  use: {
    baseURL: E2E_ORIGIN,
    locale: 'zh-CN',
    timezoneId: 'Asia/Singapore',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 60_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node .output/server/index.mjs',
    cwd: '..',
    url: E2E_ORIGIN,
    reuseExistingServer: true,
    timeout: 120_000,
    env: {
      ...e2eEnv,
      NODE_ENV: 'production',
      PORT: String(E2E_PORT),
      HOST: '127.0.0.1',
    },
  },
});
