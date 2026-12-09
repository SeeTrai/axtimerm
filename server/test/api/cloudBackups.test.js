// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RESTORE_ROUTE } from '../../src/app.js';
import { hashPassword } from '../../src/auth/password.js';
import { membersRepo } from '../../src/db/repos/members.js';
import { syncRepo } from '../../src/db/repos/sync.js';
import { aClub, aMember, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startFakeLive } from '../helpers/fakeLive.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';
const KEY = 'test-club-key-0001';
const AWAY_KEY = 'away-club-key-0002';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const live = await startFakeLive(t, { keys: { [KEY]: 'home', [AWAY_KEY]: 'away' } });
  const { url, running } = await startTestServer(t, { env: { AXTIME_LIVE_URL: live.url } });
  await running.syncSender.stop();
  const { db } = running;
  const club = aClub(db, { shortName: 'home' });
  syncRepo(db).setClubKey(club.id, KEY);
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: null, username: 'owner', role: 'owner', passwordHash });
  aUser(db, { clubId: club.id, username: 'admin', role: 'club_admin', passwordHash });
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  const owner = await loginAs('owner');
  const base = `/clubs/${club.id}/cloud-backups`;
  return { url, db, club, live, loginAs, owner, base };
}

test('only the install owner uses cloud backups', async (t) => {
  const { url, base, loginAs } = await setup(t);
  assert.equal((await apiClient(url).get(base)).status, 401);
  const admin = await loginAs('admin');
  assert.equal((await admin.get(base)).status, 403);
  assert.equal((await admin.post(base, {})).status, 403);
  assert.equal((await admin.post(`${base}/x/restore`)).status, 403);
  assert.equal((await admin.del(`${base}/x`)).status, 403);
});

test('send a backup up, list it and download it', async (t) => {
  const { url, owner, base, live } = await setup(t);
  assert.equal((await owner.post(base, { label: 'x'.repeat(61) })).status, 400);
  assert.equal((await owner.post(base, { label: 'ok', extra: 1 })).status, 400);
  const sent = await owner.post(base, { label: 'Before the season' });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.item.label, 'Before the season');
  assert.match(sent.body.local, /-manual\.axtbak$/, 'a local copy is kept too');
  const list = await owner.get(base);
  assert.deepEqual(
    list.body.items.map((/** @type {any} */ b) => b.label),
    ['Before the season'],
  );
  assert.equal(list.body.uploadProblem, null);
  const res = await fetch(`${url}/api/v1${base}/${sent.body.item.id}/file`, {
    headers: { cookie: /** @type {string} */ (owner.cookie) },
  });
  assert.equal(res.status, 200);
  assert.match(
    res.headers.get('content-disposition') ?? '',
    /axtime-cloud-\d{4}-\d{2}-\d{2}\.axtbak/,
  );
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.ok(bytes.equals(/** @type {any} */ (live.state.backups.get('home'))[0].bytes));
});

test('no key, another club here, or no internet: nothing goes up', async (t) => {
  const { db, owner, base, club, live } = await setup(t);
  aClub(db, { name: 'Other Club', shortName: 'other' });
  const two = await owner.post(base, {});
  assert.equal(two.status, 409);
  assert.match(two.body.error.message, /Other Club is here too/);
  assert.match((await owner.get(base)).body.uploadProblem, /Other Club/);
  syncRepo(db).setClubKey(club.id, null);
  assert.equal((await owner.get(base)).status, 409);
  syncRepo(db).setClubKey(club.id, KEY);
  live.state.down = true;
  const offline = await owner.get(base);
  assert.equal(offline.status, 502);
  assert.match(offline.body.error.message, /could not be reached/);
  assert.equal((await owner.get('/clubs/9999/cloud-backups')).status, 404);
});

test('restore a cloud backup; a damaged or cut-off download changes nothing', async (t) => {
  const { db, owner, base, club, live } = await setup(t);
  const sent = await owner.post(base, { label: 'Clean' });
  const id = sent.body.item.id;
  aMember(db, club.id, { firstName: 'After', lastName: 'Backup' });
  const count = () => membersRepo(db).listAll(club.id).length;
  assert.equal(count(), 1);

  for (const spoil of /** @type {const} */ (['corrupt', 'cut'])) {
    live.state.spoilDownload = spoil;
    const bad = await owner.post(`${base}/${id}/restore`);
    assert.equal(bad.status, 502, spoil);
    assert.equal(count(), 1, `${spoil}: the data is untouched`);
  }

  const done = await owner.post(`${base}/${id}/restore`);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(
    done.body.restored.clubs.map((/** @type {any} */ c) => c.shortName),
    ['home'],
  );
  assert.equal(count(), 0, 'the member added after the backup is gone');
  // The key came back with the data, and the published events go whole next time.
  assert.equal(syncRepo(db).clubKey(club.id), KEY);
});

test('another club’s backup is refused, and an RM 2.3 one goes to the importer', async (t) => {
  const { url, owner, base, live } = await setup(t);
  const theirs = live.addBackup('away', Buffer.from('not ours'));
  assert.equal((await owner.post(`${base}/${theirs.id}/restore`)).status, 404);
  assert.equal((await owner.del(`${base}/${theirs.id}`)).status, 404);
  const old = live.addBackup('home', Buffer.from('PK old rm zip'), { format: 'rm2', label: 'rm2' });
  const refused = await owner.post(`${base}/${old.id}/restore`);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /Import from RM 2/);
  const res = await fetch(`${url}/api/v1${base}/${old.id}/file`, {
    headers: { cookie: /** @type {string} */ (owner.cookie) },
  });
  assert.match(res.headers.get('content-disposition') ?? '', /rm2-cloud-backup-.*\.zip/);
  assert.equal((await owner.del(`${base}/${old.id}`)).status, 200);
  assert.equal(live.state.backups.get('home')?.length, 0);
});

test('restore requests are known the way the router knows them', () => {
  for (const path of [
    '/backups/restore',
    '/backups/axtime-2026.axtbak/restore',
    '/clubs/1/cloud-backups/abc/restore',
    '/clubs/1/cloud-backups/abc/restore/',
    '/Clubs/1/Cloud-Backups/abc/RESTORE',
  ]) {
    assert.ok(RESTORE_ROUTE.test(path), path);
  }
  for (const path of ['/clubs/1/cloud-backups', '/clubs/1/cloud-backups/abc/restore/x']) {
    assert.ok(!RESTORE_ROUTE.test(path), path);
  }
});
