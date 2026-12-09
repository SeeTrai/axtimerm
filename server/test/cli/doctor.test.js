// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  formatReport,
  isLoopbackHost,
  isLoopbackUrl,
  probeHost,
  runDoctor,
} from '../../src/cli/doctor.js';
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

test('the doctor changes nothing: no data folder, config file, WAL switch or migrations table', async (t) => {
  const parent = tempDir(t);
  const missing = path.join(parent, 'not-yet');
  const fresh = await runDoctor(
    { env: { AXTIME_DATA_DIR: missing, AXTIME_PORT: '0', AXTIME_HOST: '127.0.0.1' }, cwd: parent },
    { listPorts: noPorts, groups: () => ['dialout'] },
  );
  assert.equal(existsSync(missing), false);
  const c = byLabel(fresh.checks);
  assert.equal(c['Data folder writable'].status, 'warn');
  assert.equal(c.Database.status, 'warn');

  // An existing database that was never set up stays exactly as it was.
  const dir = tempDir(t);
  const file = path.join(dir, DB_FILE_NAME);
  const plain = new DatabaseSync(file);
  plain.exec('CREATE TABLE note (id INTEGER)');
  plain.close();
  const { checks } = await runDoctor(
    { env: { AXTIME_DATA_DIR: dir, AXTIME_PORT: '0', AXTIME_HOST: '127.0.0.1' }, cwd: dir },
    { listPorts: noPorts, groups: () => ['dialout'] },
  );
  assert.match(byLabel(checks).Database.detail, /^schema 0 /);
  assert.deepEqual(readdirSync(dir), [DB_FILE_NAME]);
  // Closed here, not in t.after: after hooks run in the order added, so the temp folder would
  // be deleted first while this connection still holds the file (EPERM on Windows).
  const after = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(after.prepare('PRAGMA journal_mode').get()?.journal_mode, 'delete');
    assert.deepEqual(
      after
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => r.name),
      ['note'],
    );
  } finally {
    after.close();
  }
});

test('a loopback bind gives phones no address and says how to fix it', async (t) => {
  const dir = tempDir(t);
  for (const host of ['127.0.0.1', '::1']) {
    const { checks } = await runDoctor(
      { env: { AXTIME_DATA_DIR: dir, AXTIME_PORT: '0', AXTIME_HOST: host }, cwd: dir },
      { listPorts: noPorts, groups: () => ['dialout'] },
    );
    const phones = byLabel(checks)['Phones connect to'];
    assert.equal(phones.status, 'warn');
    assert.match(phones.detail, /only listens on .*"0\.0\.0\.0"/);
  }
});

test('loopback and probe addresses', () => {
  assert.equal(probeHost('0.0.0.0'), '127.0.0.1');
  assert.equal(probeHost('::'), '[::1]');
  assert.equal(probeHost('::1'), '[::1]');
  assert.equal(probeHost('192.168.4.2'), '192.168.4.2');
  for (const host of ['localhost', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) {
    assert.equal(isLoopbackHost(host), true, host);
  }
  assert.equal(isLoopbackHost('192.168.4.2'), false);
  assert.equal(isLoopbackUrl('http://[::1]:5181'), true);
  assert.equal(isLoopbackUrl('http://127.0.0.1:5181'), true);
  assert.equal(isLoopbackUrl('http://10.0.0.5:5181'), false);
});

test('a running AXti.me bound to one address is found there, not on 127.0.0.1', async (t) => {
  const dir = tempDir(t);
  const server = createHttpServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ status: 'ok', version: '3.0.0' }));
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '::1', () => resolve(undefined));
    });
  } catch {
    t.skip('no IPv6 loopback here');
    return;
  }
  t.after(() => server.close());
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  const { checks } = await runDoctor(
    { env: { AXTIME_DATA_DIR: dir, AXTIME_PORT: String(port), AXTIME_HOST: '::1' }, cwd: dir },
    { listPorts: noPorts, groups: () => ['dialout'] },
  );
  assert.match(byLabel(checks).Port.detail, /AXti\.me is already running there/);
});
