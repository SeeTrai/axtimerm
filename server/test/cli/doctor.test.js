// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { formatReport, runDoctor } from '../../src/cli/doctor.js';
import { migrate } from '../../src/db/migrate.js';
import { DB_FILE_NAME, openDatabase } from '../../src/db/sqlite.js';
import { aUser } from '../builders.js';

/** @param {import('node:test').TestContext} t */
function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'axtime-doctor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const noPorts = async () => ({
  ok: /** @type {const} */ (true),
  ports: [{ path: '/dev/ttyUSB0' }],
});
const byLabel = (/** @type {import('../../src/cli/doctor.js').Check[]} */ checks) =>
  Object.fromEntries(checks.map((c) => [c.label, c]));

test('formatReport lines up the checks and sums up the problems', () => {
  const text = formatReport([
    { status: 'info', label: 'Node.js', detail: 'v26' },
    { status: 'ok', label: 'Port', detail: '5181 is free' },
    { status: 'warn', label: 'Database', detail: 'not created yet' },
  ]);
  assert.equal(
    text,
    [
      'AXti.me RM doctor: paste this when asking for help.',
      '',
      '      Node.js   v26',
      'OK    Port      5181 is free',
      'WARN  Database  not created yet',
      '',
      'No problems; 1 warning.',
    ].join('\n'),
  );
  assert.match(
    formatReport([{ status: 'fail', label: 'Port', detail: 'x' }]),
    /1 problem found\.$/,
  );
});

test('a fresh data folder: no database yet, free port, serial ports listed', async (t) => {
  const dir = tempDir(t);
  const { checks, failed } = await runDoctor(
    { env: { AXTIME_DATA_DIR: dir, AXTIME_PORT: '0', AXTIME_HOST: '127.0.0.1' }, cwd: dir },
    { listPorts: noPorts, groups: () => ['ada', 'dialout'] },
  );
  const c = byLabel(checks);
  assert.equal(failed, false);
  assert.equal(c['Data folder'].detail, dir);
  assert.equal(c['Data folder writable'].status, 'ok');
  assert.equal(c.Database.status, 'warn');
  assert.equal(c.Port.status, 'ok');
  assert.equal(c['Serial ports'].detail, '/dev/ttyUSB0');
  assert.equal(c['Serial access'], undefined);
});

test('a set-up database, a port in use and a user outside dialout', async (t) => {
  const dir = tempDir(t);
  const db = openDatabase(path.join(dir, DB_FILE_NAME));
  migrate(db);
  aUser(db, { username: 'owner' });
  db.close();
  // Something that isn't AXti.me holds the port.
  const blocker = createServer((socket) => socket.end('HTTP/1.1 404 Not Found\r\n\r\n'));
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', () => resolve(undefined)));
  t.after(() => blocker.close());
  const port = /** @type {import('node:net').AddressInfo} */ (blocker.address()).port;
  const { checks, failed } = await runDoctor(
    {
      env: { AXTIME_DATA_DIR: dir, AXTIME_PORT: String(port), AXTIME_HOST: '127.0.0.1' },
      cwd: dir,
    },
    {
      listPorts: async () => ({ ok: /** @type {const} */ (false), error: 'binding missing' }),
      groups: () => ['ada'],
    },
  );
  const c = byLabel(checks);
  assert.equal(failed, true);
  assert.equal(c.Database.status, 'ok');
  assert.match(c.Database.detail, /^schema \d+, [\d.]+ MB$/);
  assert.equal(c['Setup wizard'].detail, 'done');
  assert.equal(c.Port.status, 'fail');
  assert.match(c.Port.detail, /in use by another program/);
  assert.equal(c['Serial ports'].status, 'warn');
  if (process.platform === 'linux') assert.equal(c['Serial access'].status, 'warn');
  // Nothing personal: no usernames in the report.
  assert.equal(formatReport(checks).includes('owner'), false);
});
