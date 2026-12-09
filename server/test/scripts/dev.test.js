// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proxyTarget } from '../../../scripts/dev.js';

test('proxyTarget follows the configured port and host', () => {
  const cases = [
    { config: { host: '0.0.0.0', port: 3000 }, want: 'http://localhost:3000' },
    { config: { host: '::', port: 8080 }, want: 'http://localhost:8080' },
    { config: { host: '127.0.0.1', port: 4100 }, want: 'http://127.0.0.1:4100' },
    { config: { host: '::1', port: 4100 }, want: 'http://[::1]:4100' },
    { config: { host: '0.0.0.0', port: 0 }, want: undefined },
  ];
  for (const { config, want } of cases) assert.equal(proxyTarget(config), want);
});
