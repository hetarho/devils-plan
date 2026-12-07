import { defineConfig, devices } from '@playwright/test';

// ARCH-11: Playwright drives the built web against the real server on PGlite (tests/e2e/stack.mjs).
// `pnpm run e2e` runs Chromium; `pnpm run e2e:ci` adds WebKit, which stands in for Safari (ARCH-2).
// The specs share one server and restart it, so they run one at a time.

const PORT = Number(process.env.E2E_PORT ?? 4310);

export default defineConfig({
  testDir: 'tests/e2e',
  // Under the ignored .tmp/, so traces of failed runs never land in a commit.
  outputDir: '.tmp/playwright',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${String(PORT)}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command:
      'pnpm --filter @archive/web build && pnpm --filter @archive/server build && node tests/e2e/stack.mjs',
    url: `http://127.0.0.1:${String(PORT)}/api/health`,
    env: { VITE_BUILD_VERSION: 'e2e', E2E_VERSION: 'e2e', E2E_PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'pipe',
  },
});
