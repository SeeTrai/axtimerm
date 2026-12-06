// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createLogger } from '../src/log.js';
import { tempDir } from './helpers/tmp.js';

const clock = () => Date.UTC(2026, 5, 13, 9, 30, 0);

test('logs at or above the level, with time, level and data', () => {
  /** @type {string[]} */
  const lines = [];
  const log = createLogger({ level: 'info', stdout: { write: (l) => lines.push(l) }, clock });
  log.debug('hidden');
  log.info('server started', { port: 3000 });
  log.error('boom');
  assert.deepEqual(lines, [
    '2026-06-13T09:30:00.000Z INFO  server started {"port":3000}\n',
    '2026-06-13T09:30:00.000Z ERROR boom\n',
  ]);
});

test('errors in data are logged with their message', () => {
  /** @type {string[]} */
  const lines = [];
  const log = createLogger({ stdout: { write: (l) => lines.push(l) }, clock });
  log.error('failed', { err: new Error('disk full') });
  assert.match(lines[0], /"message":"disk full"/);
});

test('rotates the log file by size and keeps a fixed number of old files', (t) => {
  const file = path.join(tempDir(t), 'logs', 'axtime.log');
  const log = createLogger({ file, maxBytes: 100, keep: 2, stdout: null, clock });
  for (let i = 0; i < 10; i++) log.info(`line ${i} ${'x'.repeat(20)}`);
  log.close();

  assert.ok(existsSync(file));
  assert.ok(existsSync(`${file}.1`));
  assert.ok(existsSync(`${file}.2`));
  assert.ok(!existsSync(`${file}.3`));
  assert.ok(readFileSync(file, 'utf8').length <= 100);
  assert.match(readFileSync(file, 'utf8'), /line 9/);
});
