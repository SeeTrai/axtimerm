// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { lanUrls, startServer } from '../src/index.js';
import { tempDir } from './helpers/tmp.js';

test('startServer boots, answers health checks and stops cleanly', async (t) => {
  const dataDir = tempDir(t);
  const running = await startServer({
    env: { AXTIME_DATA_DIR: dataDir, AXTIME_PORT: '0', AXTIME_HOST: '127.0.0.1' },
    stdout: null,
  });
  t.after(() => running.stop());

  const res = await fetch(`http://127.0.0.1:${running.port}/api/v1/health`);
  assert.equal(res.status, 200);
  assert.equal(/** @type {any} */ (await res.json()).status, 'ok');
  assert.ok(existsSync(path.join(dataDir, 'axtime.config.json')));
  assert.ok(existsSync(path.join(dataDir, 'logs', 'axtime.log')));

  await running.stop();
  assert.equal(running.server.listening, false);
});

test('lanUrls lists localhost and every external IPv4 address', () => {
  /** @type {any} */
  const interfaces = {
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    wlan0: [
      { family: 'IPv4', address: '192.168.4.20', internal: false },
      { family: 'IPv6', address: 'fe80::1', internal: false },
    ],
    eth0: [{ family: 'IPv4', address: '10.0.0.5', internal: false }],
  };
  assert.deepEqual(lanUrls('0.0.0.0', 3000, interfaces), [
    'http://localhost:3000',
    'http://192.168.4.20:3000',
    'http://10.0.0.5:3000',
  ]);
  assert.deepEqual(lanUrls('127.0.0.1', 3000, interfaces), ['http://127.0.0.1:3000']);
  assert.deepEqual(lanUrls('::1', 3000, interfaces), ['http://[::1]:3000']);
});
