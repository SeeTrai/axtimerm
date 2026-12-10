// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localDate } from '../../src/api/server.js';
import { hashPassword } from '../../src/auth/password.js';
import { aClub, anEvent, aSeason, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startFakeGitHub } from '../helpers/fakeGitHub.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/**
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string>} [env]
 */
async function setup(t, env = {}) {
  const gh = await startFakeGitHub(t);
  gh.state.releases.push({ tag: 'v99.0.0', body: 'Big news', files: {} });
  const { url, running, dataDir } = await startTestServer(t, {
    env: { AXTIME_UPDATES_URL: gh.url, ...env },
  });
  const { db } = running;
  const club = aClub(db, { shortName: 'home' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: null, username: 'owner', role: 'owner', passwordHash });
  aUser(db, { clubId: club.id, username: 'admin', role: 'club_admin', passwordHash });
  aUser(db, { clubId: club.id, username: 'keeper', role: 'time_keeper', passwordHash });
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  return { url, db, club, gh, dataDir, loginAs };
}

test('only the owner and club admins see server settings', async (t) => {
  const { url, loginAs } = await setup(t);
  assert.equal((await apiClient(url).get('/server')).status, 401);
  const keeper = await loginAs('keeper');
  assert.equal((await keeper.get('/server')).status, 403);
  assert.equal((await keeper.post('/server/updates/check', {})).status, 403);
  assert.equal((await keeper.post('/server/updates/download', { version: '1.0.0' })).status, 403);
  assert.equal((await keeper.del('/server/updates/download')).status, 403);
  assert.equal((await keeper.get('/server/updates/download')).status, 403);
  for (const who of ['owner', 'admin']) {
    assert.equal((await (await loginAs(who)).get('/server')).status, 200, who);
  }
});

test('the data folder, version, how it runs, and today’s events', async (t) => {
  const { db, club, dataDir, loginAs } = await setup(t);
  const season = aSeason(db, club.id);
  const scope = { clubId: club.id, seasonId: season.id };
  anEvent(db, scope, { name: 'Today', date: localDate(Date.now()) });
  anEvent(db, scope, { name: 'Long ago', date: '2001-01-01' });
  const res = await (await loginAs('admin')).get('/server');
  assert.equal(res.body.dataDir, dataDir);
  assert.match(res.body.version, /^\d+\.\d+\.\d+/);
  assert.equal(res.body.install.packaged, false, 'tests run from source');
  assert.equal(res.body.updates.enabled, true);
  assert.match(res.body.updates.releasesUrl, /^https:\/\/github\.com\/.+\/releases$/);
  assert.deepEqual(
    res.body.eventsNow.map((/** @type {any} */ e) => e.name),
    ['Today'],
  );
});

test('check for updates: validated, works, and fails gently offline', async (t) => {
  const { gh, loginAs } = await setup(t);
  const owner = await loginAs('owner');
  assert.equal(
    (await owner.post('/server/updates/check', { includePrereleases: 'yes' })).status,
    400,
  );
  assert.equal((await owner.post('/server/updates/check', { other: 1 })).status, 400);
  const found = await owner.post('/server/updates/check', { includePrereleases: true });
  assert.equal(found.status, 200);
  assert.equal(found.body.latest.version, '99.0.0');
  assert.equal(found.body.updateAvailable, true);
  assert.equal(found.body.newer[0].notes, 'Big news');
  assert.ok(
    found.body.sourceSteps.some((/** @type {any} */ s) =>
      s.commands?.includes('git checkout v99.0.0'),
    ),
    'a source checkout gets git steps',
  );
  gh.state.down = true;
  const offline = await owner.post('/server/updates/check', { includePrereleases: false });
  assert.equal(offline.status, 200);
  assert.equal(offline.body.ok, false);
  assert.match(offline.body.problem, /internet/);
});

test('download: validated, refused for a source checkout, nothing to delete', async (t) => {
  const { loginAs } = await setup(t);
  const owner = await loginAs('owner');
  assert.equal((await owner.post('/server/updates/download', {})).status, 400);
  assert.equal((await owner.post('/server/updates/download', { version: '../x' })).status, 400);
  await owner.post('/server/updates/check', { includePrereleases: false });
  const refused = await owner.post('/server/updates/download', { version: '99.0.0' });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error.message, /source checkout/);
  const status = await owner.get('/server/updates/download');
  assert.equal(status.body.download.state, 'idle');
  assert.equal((await owner.del('/server/updates/download')).status, 200);
});

test('turned off on this computer', async (t) => {
  const { loginAs } = await setup(t, { AXTIME_UPDATES_ENABLED: '0' });
  const owner = await loginAs('owner');
  assert.equal((await owner.get('/server')).body.updates.enabled, false);
  assert.equal((await owner.post('/server/updates/check', {})).status, 409);
  assert.equal((await owner.post('/server/updates/download', { version: '1.0.0' })).status, 409);
});
