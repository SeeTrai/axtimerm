// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { listMigrations, MigrationError, migrate } from '../src/db/migrate.js';
import { openDatabase } from '../src/db/sqlite.js';
import { lanUrls, startServer } from '../src/index.js';
import { EVENTS, STREAMS } from '../src/realtime/events.js';
import { aClub, anEvent, aSeason } from './builders.js';
import { startTestServer } from './helpers/server.js';
import { tempDir } from './helpers/tmp.js';

test('startServer boots, answers health checks and stops cleanly', async (t) => {
  const { running, url, dataDir } = await startTestServer(t);

  const res = await fetch(`${url}/api/v1/health`);
  assert.equal(res.status, 200);
  const health = /** @type {any} */ (await res.json());
  assert.equal(health.status, 'ok');
  assert.deepEqual(health.db, {
    path: path.join(dataDir, 'axtime.db'),
    schemaVersion: listMigrations().at(-1)?.version,
  });
  assert.ok(existsSync(path.join(dataDir, 'axtime.config.json')));
  assert.ok(existsSync(path.join(dataDir, 'logs', 'axtime.log')));

  await running.stop();
  assert.equal(running.server.listening, false);
  assert.equal(running.db.raw.isOpen, false);
});

test('startServer backs up an older database before upgrading it', async (t) => {
  const dataDir = tempDir(t);
  const oldMigrations = tempDir(t);
  for (const m of listMigrations().slice(0, 3)) {
    copyFileSync(m.file, path.join(oldMigrations, path.basename(m.file)));
  }
  const db = openDatabase(path.join(dataDir, 'axtime.db'));
  migrate(db, { dir: oldMigrations });
  db.close();
  const running = await startServer({
    env: { AXTIME_DATA_DIR: dataDir, AXTIME_PORT: '0', AXTIME_HOST: '127.0.0.1' },
    stdout: null,
  });
  await running.stop();
  assert.deepEqual(
    readdirSync(path.join(dataDir, 'backups')).map((name) => name.replace(/\d{8}-\d{6}/, 'T')),
    ['axtime-T-before-upgrade.axtbak'],
  );
});

test('startServer refuses a database from a newer version', async (t) => {
  const dataDir = tempDir(t);
  const db = openDatabase(path.join(dataDir, 'axtime.db'));
  migrate(db);
  db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (999, ?, 0)').run(
    'from_the_future',
  );
  db.close();
  await assert.rejects(
    startServer({ env: { AXTIME_DATA_DIR: dataDir, AXTIME_PORT: '0' }, stdout: null }),
    (err) => err instanceof MigrationError,
  );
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

/**
 * @param {import('socket.io-client').Socket} socket
 * @param {string} event
 * @returns {Promise<any[]>}
 */
const once = (socket, event) =>
  new Promise((resolve) => socket.once(event, (/** @type {any[]} */ ...args) => resolve(args)));

test('after a restore, open screens reconnect by themselves and get the restored data', async (t) => {
  const { running, url } = await startTestServer(t);
  const club = aClub(running.db);
  const event = anEvent(running.db, { clubId: club.id, seasonId: aSeason(running.db, club.id).id });
  const saved = running.backups.create('manual');

  const socket = connect(url, { transports: ['websocket'], reconnectionDelay: 50 });
  t.after(() => socket.close());
  await once(socket, 'connect');
  const joined = await socket.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.RESULTS,
  });
  assert.equal(joined.ok, true);

  const done = await running.backups.restore(
    readFileSync(path.join(running.backups.dir, saved.name)),
    { actor: null, source: saved.name },
  );
  assert.ok(done.ok);
  // Not a server-side disconnect: the client reconnects on its own.
  const [reason] = await once(socket, 'disconnect');
  assert.equal(reason, 'transport close');
  await once(socket, 'connect');
  // The seq it held no longer matches, so it gets a fresh snapshot.
  const init = once(socket, EVENTS.RESULTS_INIT);
  const again = await socket.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.RESULTS,
    seq: joined.seq,
  });
  assert.equal(again.upToDate, false);
  await init;
});
