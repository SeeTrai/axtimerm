// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, expect } from '@playwright/test';
import { coverageEnabled, coverageReport } from './coverage.js';

/**
 * Records into `urls` every request any page of `context` makes to a host other than the local
 * server (offline rule). Call it for each extra browser context a test opens.
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string[]} urls
 */
export function recordOutsideRequests(context, urls) {
  context.on('request', (request) => {
    const { protocol, hostname } = new URL(request.url());
    if (protocol === 'data:' || protocol === 'blob:') return;
    if (hostname !== '127.0.0.1' && hostname !== 'localhost') urls.push(request.url());
  });
}

/**
 * Every request to a host other than the local server from the test's own context (`page` and
 * any page it opens), so each test can assert the app works with no internet.
 */
export const test = base.extend({
  /** @type {string[]} */
  outsideRequests: async ({ context }, use) => {
    /** @type {string[]} */
    const urls = [];
    recordOutsideRequests(context, urls);
    await use(urls);
  },
  // With AXTIME_E2E_COVERAGE=1, records which app code the test's page ran (coverage.js). Pages
  // in extra browser contexts that a test opens itself aren't recorded.
  page: async ({ page, browserName }, use) => {
    const record = coverageEnabled && browserName === 'chromium';
    if (record) await page.coverage.startJSCoverage({ resetOnNavigation: false });
    await use(page);
    if (!record) return;
    // A test that skips itself can leave nothing recorded.
    const coverage = await page.coverage.stopJSCoverage().catch(() => []);
    if (Array.isArray(coverage) && coverage.length > 0) await coverageReport().add(coverage);
  },
});

export { expect };
