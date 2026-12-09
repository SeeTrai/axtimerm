// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { aClub, anEvent, aParticipant, aSeason, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startFakeLive } from '../helpers/fakeLive.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';
const KEY = 'test-club-key-0001';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const live = await startFakeLive(t, { keys: { [KEY]: 'home' } });
  const { url, running } = await startTestServer(t, { env: { AXTIME_LIVE_URL: live.url } });
  const { db } = running;
  // Tests send with sendNow(), so the background sender must not race them.
  await running.syncSender.stop();
  const club = aClub(db, { shortName: 'home' });
  const other = aClub(db, { shortName: 'away' });
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  aParticipant(db, event.id, { carNumber: '1' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
    ['admin', 'club_admin', club.id],
    ['tk', 'time_keeper', club.id],
    ['reg', 'registrar', club.id],
    ['away', 'club_admin', other.id],
  ])) {
    aUser(db, { clubId, username, role, passwordHash });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  return { url, running, db, club, event, live, loginAs };
}

test('only people who may publish results see or change an event’s sync', async (t) => {
  const { url, event, loginAs } = await setup(t);
  assert.equal((await apiClient(url).get(`/events/${event.id}/sync`)).status, 401);
  for (const who of ['reg', 'away']) {
    const api = await loginAs(who);
    assert.equal((await api.get(`/events/${event.id}/sync`)).status, 403);
    assert.equal((await api.post(`/events/${event.id}/sync`, { action: 'publish' })).status, 403);
  }
  const tk = await loginAs('tk');
  assert.equal((await tk.get(`/events/${event.id}/sync`)).status, 200);
  assert.equal((await tk.post(`/events/${event.id}/sync`, { action: 'nope' })).status, 400);
  assert.equal((await tk.post(`/events/${event.id}/sync`, {})).status, 400);
  assert.equal((await tk.get('/events/9999/sync')).status, 404);
});

test('only a club admin sets the key, and it is never sent back', async (t) => {
  const { club, loginAs } = await setup(t);
  for (const who of ['tk', 'away']) {
    const api = await loginAs(who);
    assert.equal((await api.put(`/clubs/${club.id}/sync`, { key: KEY })).status, 403);
    assert.equal((await api.get(`/clubs/${club.id}/sync`)).status, 403);
    assert.equal((await api.post(`/clubs/${club.id}/sync/test`)).status, 403);
  }
  const admin = await loginAs('admin');
  assert.equal((await admin.put(`/clubs/${club.id}/sync`, { key: 'short' })).status, 400);
  assert.equal(
    (await admin.put(`/clubs/${club.id}/sync`, { key: 'has a space in it ok' })).status,
    400,
  );
  assert.equal((await admin.put(`/clubs/${club.id}/sync`, {})).status, 400);
  const tested = await admin.post(`/clubs/${club.id}/sync/test`);
  assert.equal(tested.status, 409, 'nothing to test without a key');
  const saved = await admin.put(`/clubs/${club.id}/sync`, { key: KEY });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.hasKey, true);
  const read = await admin.get(`/clubs/${club.id}/sync`);
  assert.equal(read.body.hasKey, true);
  assert.match(read.body.server, /^127\.0\.0\.1:\d+$/);
  assert.ok(!JSON.stringify(read.body).includes(KEY));
  const ok = await admin.post(`/clubs/${club.id}/sync/test`);
  assert.deepEqual(ok.body, {
    ok: true,
    club: { name: 'Club home', slug: 'home', url: 'https://home.test' },
  });
  await admin.put(`/clubs/${club.id}/sync`, { key: 'not-the-right-key-at-all' });
  const bad = await admin.post(`/clubs/${club.id}/sync/test`);
  assert.equal(bad.body.ok, false);
  assert.match(bad.body.message, /did not accept the club key/);
  assert.equal((await admin.put(`/clubs/${club.id}/sync`, { key: null })).body.hasKey, false);
});

test('publish, send, pause and resync an event', async (t) => {
  const { running, club, event, live, loginAs } = await setup(t);
  const tk = await loginAs('tk');
  const off = await tk.get(`/events/${event.id}/sync`);
  assert.equal(off.body.sync.status, 'off');
  assert.equal((await tk.post(`/events/${event.id}/sync`, { action: 'resync' })).status, 409);
  const published = await tk.post(`/events/${event.id}/sync`, { action: 'publish' });
  assert.equal(published.body.sync.status, 'no_key');
  const admin = await loginAs('admin');
  await admin.put(`/clubs/${club.id}/sync`, { key: KEY });
  assert.equal((await tk.get(`/events/${event.id}/sync`)).body.sync.status, 'waiting');
  assert.equal(await running.syncSender.sendNow(), true);
  const sent = (await tk.get(`/events/${event.id}/sync`)).body.sync;
  assert.equal(sent.status, 'up_to_date');
  assert.match(sent.liveUrl, /^https:\/\/home\.test\/e\//);
  assert.equal(live.state.requests.filter((r) => r.path === '/api/v1/ingest').length, 1);

  const resync = await tk.post(`/events/${event.id}/sync`, { action: 'resync' });
  assert.equal(resync.body.sync.status, 'waiting');
  assert.equal(resync.body.sync.needsFull, true);
  const paused = await tk.post(`/events/${event.id}/sync`, { action: 'pause' });
  assert.equal(paused.body.sync.status, 'paused');

  live.state.down = true;
  await tk.post(`/events/${event.id}/sync`, { action: 'publish' });
  assert.equal(await running.syncSender.sendNow(), false);
  assert.equal((await tk.get(`/events/${event.id}/sync`)).body.sync.status, 'offline');
});
