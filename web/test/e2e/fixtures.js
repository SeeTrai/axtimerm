// SPDX-License-Identifier: GPL-3.0-only
import { test as base, expect } from '@playwright/test';

/**
 * A `page` that records every request to a host other than the local server, so each test can
 * assert the app works with no internet (offline rule).
 */
export const test = base.extend({
  /** @type {string[]} */
  outsideRequests: async ({ page }, use) => {
    /** @type {string[]} */
    const urls = [];
    page.on('request', (request) => {
      const { protocol, hostname } = new URL(request.url());
      if (protocol === 'data:' || protocol === 'blob:') return;
      if (hostname !== '127.0.0.1' && hostname !== 'localhost') urls.push(request.url());
    });
    await use(urls);
  },
});

export { expect };
