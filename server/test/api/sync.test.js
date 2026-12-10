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
  // Link tests run passes themselves too.
  await running.liveLink.stop();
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

test('only a club admin links the club to live, and the poll secret never leaves the server', async (t) => {
  const { club, live, loginAs } = await setup(t);
  for (const who of ['tk', 'away']) {
    const api = await loginAs(who);
    assert.equal((await api.post(`/clubs/${club.id}/sync/link`)).status, 403);
    assert.equal(
      (await api.post(`/clubs/${club.id}/sync/link/code`, { code: 'ABCD-2345' })).status,
      403,
    );
    assert.equal((await api.del(`/clubs/${club.id}/sync/link`)).status, 403);
    assert.equal((await api.post(`/clubs/${club.id}/sync/disconnect`)).status, 403);
  }
  const admin = await loginAs('admin');
  assert.equal((await admin.post(`/clubs/${club.id}/sync/link`, { extra: 1 })).status, 400);
  assert.equal((await admin.post(`/clubs/${club.id}/sync/link/code`, {})).status, 400);
  assert.equal((await admin.post(`/clubs/${club.id}/sync/link/code`, { code: 'x' })).status, 400);
  for (const code of ['A------B', 'ABCDEFGHJ', 'ABCD-234']) {
    const res = await admin.post(`/clubs/${club.id}/sync/link/code`, { code });
    assert.equal(res.status, 400, code);
  }
  assert.equal((await admin.post('/clubs/9999/sync/link')).status, 404);

  const started = await admin.post(`/clubs/${club.id}/sync/link`);
  assert.equal(started.status, 201);
  assert.equal(started.body.link.status, 'waiting');
  assert.equal(started.body.link.code, 'PAIR-0001');
  assert.equal(started.body.enabled, true);
  assert.ok(started.body.install.name.length > 0);
  assert.ok(!JSON.stringify(started.body).includes('poll-secret'));
  const sent = live.state.pairings.get('poll-secret-1')?.start;
  assert.equal(sent.club.shortName, 'home');
  assert.match(sent.install.id, /^[0-9a-f-]{36}$/);

  const cancelled = await admin.del(`/clubs/${club.id}/sync/link`);
  assert.equal(cancelled.body.link, null);

  // A key pasted by hand ends a pairing under way.
  await admin.post(`/clubs/${club.id}/sync/link`);
  const pasted = await admin.put(`/clubs/${club.id}/sync`, { key: KEY });
  assert.equal(pasted.body.link, null);
  await admin.put(`/clubs/${club.id}/sync`, { key: null });

  const code = live.makeConnectCode('home');
  const linked = await admin.post(`/clubs/${club.id}/sync/link/code`, { code });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.hasKey, true);
  assert.equal(linked.body.link, null);
  assert.deepEqual(linked.body.club, { name: 'Club home', url: 'https://home.test' });
  assert.ok(!JSON.stringify(linked.body).includes(KEY));

  const gone = await admin.post(`/clubs/${club.id}/sync/disconnect`);
  assert.equal(gone.body.hasKey, false);
  assert.equal(gone.body.toldLive, true);
});

test('starting a pairing with live out of reach is a 502 with what to do instead', async (t) => {
  const { club, live, loginAs } = await setup(t);
  live.state.down = true;
  const admin = await loginAs('admin');
  const res = await admin.post(`/clubs/${club.id}/sync/link`);
  assert.equal(res.status, 502);
  assert.match(res.body.error.message, /connect code/);
});

test('with live turned off on this computer, club live settings can be read but not changed', async (t) => {
  const live = await startFakeLive(t, { keys: { [KEY]: 'home' } });
  const { url, running } = await startTestServer(t, {
    env: { AXTIME_LIVE_URL: live.url, AXTIME_LIVE_ENABLED: '0' },
  });
  const club = aClub(running.db, { shortName: 'home' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(running.db, { clubId: club.id, username: 'admin', role: 'club_admin', passwordHash });
  const admin = apiClient(url);
  await admin.post('/auth/login', { username: 'admin', password: PASSWORD });
  const read = await admin.get(`/clubs/${club.id}/sync`);
  assert.equal(read.status, 200);
  assert.equal(read.body.enabled, false);
  assert.equal((await admin.post(`/clubs/${club.id}/sync/link`)).status, 503);
  assert.equal((await admin.put(`/clubs/${club.id}/sync`, { key: KEY })).status, 503);
  assert.equal(
    (await admin.post(`/clubs/${club.id}/sync/link/code`, { code: 'ABCD-2345' })).status,
    503,
  );
  running.db
    .prepare('INSERT INTO sync_clubs (club_id, club_key, updated_at) VALUES (?, ?, 0)')
    .run(club.id, KEY);
  assert.equal((await admin.post(`/clubs/${club.id}/sync/disconnect`)).status, 503);
  aUser(running.db, { clubId: null, username: 'owner', role: 'owner', passwordHash });
  const owner = apiClient(url);
  await owner.post('/auth/login', { username: 'owner', password: PASSWORD });
  assert.equal((await owner.get(`/clubs/${club.id}/cloud-backups`)).status, 503);
  assert.equal(live.state.requests.length, 0, 'nothing was sent');
});

test('the club home asks to go online until connected or told not to, never for the demo club', async (t) => {
  const { club, loginAs, live } = await setup(t);
  const admin = await loginAs('admin');
  assert.equal((await admin.get(`/clubs/${club.id}/sync`)).body.prompt, true);
  assert.equal(
    (await (await loginAs('tk')).put(`/clubs/${club.id}/sync/prompt`, { hidden: true })).status,
    403,
  );
  assert.equal((await admin.put(`/clubs/${club.id}/sync/prompt`, {})).status, 400);
  const hidden = await admin.put(`/clubs/${club.id}/sync/prompt`, { hidden: true });
  assert.equal(hidden.body.prompt, false);
  assert.equal(
    (await admin.put(`/clubs/${club.id}/sync/prompt`, { hidden: false })).body.prompt,
    true,
  );
  // A code live refused ends the attempt: the banner comes back.
  const refused = await admin.post(`/clubs/${club.id}/sync/link/code`, { code: 'ZZZZ-ZZZZ' });
  assert.equal(refused.body.link.status, 'refused');
  assert.equal(refused.body.prompt, true);
  await admin.post(`/clubs/${club.id}/sync/link/code`, { code: live.makeConnectCode('home') });
  assert.equal((await admin.get(`/clubs/${club.id}/sync`)).body.prompt, false, 'connected');
});
