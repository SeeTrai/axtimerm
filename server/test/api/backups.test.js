// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { clubsRepo } from '../../src/db/repos/clubs.js';
import { readBackup } from '../../src/services/backup.js';
import { aClub, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { shortName: 'bay' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: null, username: 'owner', role: 'owner', passwordHash });
  aUser(db, { clubId: club.id, username: 'admin', role: 'club_admin', passwordHash });
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  return { url, db, loginAs };
}

/**
 * @param {string} url
 * @param {string | null} cookie
 * @param {Uint8Array} bytes
 * @param {Record<string, string>} [headers]
 */
function upload(url, cookie, bytes, headers = { 'x-axtime-upload': '1' }) {
  return fetch(`${url}/api/v1/backups/restore`, {
    method: 'POST',
    headers: { ...headers, ...(cookie ? { cookie } : {}) },
    body: bytes,
  });
}

test('only the install owner may list, make, download or restore backups', async (t) => {
  const { url, loginAs } = await setup(t);
  assert.equal((await apiClient(url).get('/backups')).status, 401);
  const admin = await loginAs('admin');
  assert.equal((await admin.get('/backups')).status, 403);
  assert.equal((await admin.post('/backups')).status, 403);
  assert.equal((await admin.get('/backups/axtime-20260601-080000-manual.axtbak')).status, 403);
  assert.equal(
    (await admin.post('/backups/axtime-20260601-080000-manual.axtbak/restore')).status,
    403,
  );
  assert.equal((await upload(url, admin.cookie, new Uint8Array([1]))).status, 403);
});

test('the owner makes, lists and downloads a backup', async (t) => {
  const { url, loginAs } = await setup(t);
  const owner = await loginAs('owner');
  assert.equal((await owner.post('/backups', { kind: 'daily' })).status, 400);
  const made = await owner.post('/backups');
  assert.equal(made.status, 201);
  assert.match(made.body.item.name, /^axtime-\d{8}-\d{6}-manual\.axtbak$/);
  const list = await owner.get('/backups');
  assert.deepEqual(
    list.body.items.map((/** @type {any} */ b) => b.name),
    [made.body.item.name],
  );

  const res = await fetch(`${url}/api/v1/backups/${made.body.item.name}`, {
    headers: { cookie: /** @type {string} */ (owner.cookie) },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition') ?? '', /attachment; filename="?axtime-/);
  const read = readBackup(new Uint8Array(await res.arrayBuffer()));
  assert.ok(read.ok);
  assert.deepEqual(
    read.manifest.clubs.map((c) => c.shortName),
    ['bay'],
  );
  assert.equal((await owner.get('/backups/..%2Faxtime.db')).status, 404);
  assert.equal((await owner.get('/backups/axtime-20000101-000000-manual.axtbak')).status, 404);
});

test('restore from an upload or a listed backup puts the data back', async (t) => {
  const { url, db, loginAs } = await setup(t);
  const owner = await loginAs('owner');
  const made = (await owner.post('/backups')).body.item;
  const file = await fetch(`${url}/api/v1/backups/${made.name}`, {
    headers: { cookie: /** @type {string} */ (owner.cookie) },
  });
  const bytes = new Uint8Array(await file.arrayBuffer());
  aClub(db, { shortName: 'later' });

  const bad = await upload(url, owner.cookie, new Uint8Array([1, 2, 3]));
  assert.equal(bad.status, 400);
  assert.match(/** @type {any} */ (await bad.json()).error.fields.file, /not an AXti.me backup/);
  // Without the upload header the CSRF guard turns it away.
  assert.notEqual((await upload(url, owner.cookie, bytes, {})).status, 200);

  const done = await upload(url, owner.cookie, bytes);
  assert.equal(done.status, 200);
  const body = /** @type {any} */ (await done.json());
  assert.deepEqual(
    body.restored.clubs.map((/** @type {any} */ c) => c.shortName),
    ['bay'],
  );
  assert.match(body.before, /-before-restore\.axtbak$/);
  assert.deepEqual(
    clubsRepo(db)
      .list()
      .map((c) => c.shortName),
    ['bay'],
  );

  // The session was in the backup, so the owner is still signed in; undo with the listed one.
  const undo = await owner.post(`/backups/${body.before}/restore`);
  assert.equal(undo.status, 200);
  assert.deepEqual(
    clubsRepo(db)
      .list()
      .map((c) => c.shortName)
      .sort(),
    ['bay', 'later'],
  );
  assert.equal(
    (await owner.post('/backups/axtime-20000101-000000-manual.axtbak/restore')).status,
    404,
  );
});
