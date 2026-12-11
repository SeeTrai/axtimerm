// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventsRepo } from '../../src/db/repos/events.js';
import { runGroupsRepo } from '../../src/db/repos/runGroups.js';
import { createConnectInfo } from '../../src/services/connectInfo.js';
import { createSync } from '../../src/services/sync.js';
import { VERSION } from '../../src/version.js';
import { aClub, anEvent, aSeason } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { testDb } from '../helpers/db.js';
import { startTestServer } from '../helpers/server.js';

test('GET /connect is public and names this RM, what it can do and the live event', async (t) => {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const api = apiClient(url);

  const none = await api.get('/connect');
  assert.equal(none.status, 200);
  assert.equal(none.body.app, 'axtime-rm');
  assert.equal(none.body.version, VERSION);
  assert.equal(none.body.api, '/api/v1');
  assert.ok(none.body.capabilities.includes('worker-pin-login'));
  assert.ok(none.body.capabilities.includes('live-status'));
  assert.ok(none.body.capabilities.includes('entry-codes'));
  assert.equal(none.body.liveEvent, null);

  const club = aClub(db, { name: 'Home Club', shortName: 'home' });
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { name: 'Event 3' });
  const events = eventsRepo(db);
  events.setLive(event.id);
  const [red] = runGroupsRepo(db).replaceAll(event.id, [{ name: 'Red', color: '#d32f2f' }]);
  events.setSession(event.id, 1, red.id);

  const live = await api.get('/connect');
  assert.equal(live.headers.get('cache-control'), 'no-store');
  assert.deepEqual(live.body.liveEvent, {
    id: event.id,
    name: 'Event 3',
    date: event.date,
    club: { id: club.id, name: 'Home Club', shortName: 'home' },
    sessions: event.sessions,
    currentSession: 1,
    currentRunGroup: { id: red.id, name: 'Red', color: '#d32f2f' },
    liveSync: { status: 'off', liveUrl: null },
  });
});

test('the live sync status shows the word and, once published, the live page only', (t) => {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  eventsRepo(db).setLive(event.id);
  const sync = createSync({ db, clock: () => 1_000 });
  const info = createConnectInfo({ db, version: '3.0.0', sync });

  assert.deepEqual(info().liveEvent?.liveSync, { status: 'off', liveUrl: null });
  sync.publish(event.id);
  assert.deepEqual(info().liveEvent?.liveSync, { status: 'no_key', liveUrl: null });
  sync.setClubKey(club.id, 'test-club-key-0001');
  const waiting = info().liveEvent?.liveSync;
  assert.ok(waiting && ['waiting', 'up_to_date'].includes(waiting.status));
  assert.deepEqual(Object.keys(waiting ?? {}).sort(), ['liveUrl', 'status']);
  sync.pause(event.id);
  assert.equal(info().liveEvent?.liveSync.status, 'paused');

  // live.axti.me turned off on this computer: nothing goes out, so it reads as off.
  const offline = createConnectInfo({ db, version: '3.0.0', sync, liveEnabled: false });
  assert.deepEqual(offline().liveEvent?.liveSync, { status: 'off', liveUrl: null });
});
