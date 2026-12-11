// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// One throwaway data folder per run. Workers load this file too, so create it only once and pass
// it on through the environment.
process.env.AXTIME_E2E_DATA_DIR ??= mkdtempSync(path.join(tmpdir(), 'axtime-e2e-'));
// Pretend USB drives (phase 12): each folder in here is listed as a drive.
process.env.AXTIME_E2E_USB_ROOT ??= mkdtempSync(path.join(tmpdir(), 'axtime-e2e-usb-'));

// Paths are absolute so the root playwright.config.js (which re-exports this file) runs the same
// suite from the repository root, as editors such as Cursor and VS Code do.
const here = import.meta.dirname;

const port = Number(process.env.AXTIME_E2E_PORT ?? 4310);
// Set this to use an already installed Chromium instead of `npx playwright install chromium`.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;

export default defineConfig({
  testDir: path.join(here, 'test/e2e'),
  outputDir: path.join(here, 'test-results'),
  globalSetup: path.join(here, 'test/e2e/global-setup.js'),
  globalTeardown: path.join(here, 'test/e2e/global-teardown.js'),
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'off',
    launchOptions: { executablePath },
  },
  projects: [
    // Runs the first-run wizard once against the fresh data folder; every other test needs a
    // set-up install, so the device projects depend on it.
    {
      name: 'setup',
      testMatch: /setup\.spec\.js$/,
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
    },
    {
      name: 'desktop',
      testIgnore: /(setup|clubs|demo|rm-import|usb-backup)\.spec\.js$/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
    },
    {
      name: 'phone',
      testIgnore: /(setup|clubs|demo|rm-import|usb-backup)\.spec\.js$/,
      dependencies: ['setup'],
      use: { ...devices['Pixel 7'], launchOptions: { executablePath } },
    },
    // Changes club settings and adds a second club, which would disturb the device projects'
    // single-club expectations, so it runs once after them.
    {
      name: 'clubs',
      testMatch: /clubs\.spec\.js$/,
      dependencies: ['desktop', 'phone'],
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
    },
    // Adds a club by importing an RM 2 backup, after the clubs spec, which expects one club.
    {
      name: 'rm-import',
      testMatch: /rm-import\.spec\.js$/,
      dependencies: ['clubs'],
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
    },
    // Adds and removes the demo club (another club, and a few seconds of work), so it runs on
    // its own at the end.
    {
      name: 'demo',
      testMatch: /demo\.spec\.js$/,
      dependencies: ['rm-import'],
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
    },
    // The USB live backup's red bar shows on every operator screen while it runs, so it runs on
    // its own at the very end.
    {
      name: 'usb',
      testMatch: /usb-backup\.spec\.js$/,
      dependencies: ['demo'],
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
    },
  ],
  webServer: {
    // Serves the already built web/dist (test:e2e runs `vite build` first).
    command: 'node ../server/src/index.js',
    cwd: here,
    url: `http://127.0.0.1:${port}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      AXTIME_PORT: String(port),
      AXTIME_HOST: '127.0.0.1',
      AXTIME_DATA_DIR: process.env.AXTIME_E2E_DATA_DIR,
      AXTIME_LOG_LEVEL: 'warn',
      // Live sync (phase 10) goes to a closed local port, never to the real live.axti.me.
      AXTIME_LIVE_URL: 'http://127.0.0.1:9',
      // So does MotorsportReg (phase 11), never the real api.motorsportreg.com.
      AXTIME_MSR_URL: 'http://127.0.0.1:9/rest',
      // MSR is paused by default; e2e turns it on to keep its screens tested (clubs.spec.js
      // checks the paused card by answering the status read itself).
      AXTIME_MSR_ENABLED: '1',
      AXTIME_USB_ROOTS: process.env.AXTIME_E2E_USB_ROOT,
      // Every test logs in from 127.0.0.1, in parallel: far more logins a minute than one real
      // device makes. The limits have their own tests (server/test/auth/rateLimit.test.js).
      AXTIME_RATE_LIMIT: '0',
    },
  },
});
