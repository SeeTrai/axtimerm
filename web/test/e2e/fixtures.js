// SPDX-License-Identifier: AGPL-3.0-only
import { test as base, expect } from '@playwright/test';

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
});

export { expect };
