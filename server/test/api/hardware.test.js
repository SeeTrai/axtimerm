// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../../src/auth/password.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { settingsRepo } from '../../src/db/repos/settings.js';
import { DEMO_SETTINGS_KEY } from '../../src/services/demo.js';
import { aClub, anEvent, aParticipant, aSeason, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';
const FIXTURE = fileURLToPath(
  new URL('../fixtures/hardware/jacircuits-chrono/derived-ten-runs.axtcap', import.meta.url),
);

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running, dataDir } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db);
  const other = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
    ['owner', 'owner', null],
    ['keeper', 'time_keeper', club.id],
    ['queuer', 'car_queuer', club.id],
    ['away', 'time_keeper', other.id],
  ])) {
    aUser(db, { clubId, username, role, passwordHash });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  const goLive = () => eventsRepo(db).setLive(event.id);
  return { url, db, event, dataDir, loginAs, goLive };
}

test('while the demo club’s event is live, only the owner manages the real timer', async (t) => {
  const { url, db, event, loginAs } = await setup(t);
  // Make the test club stand in for the demo club (its logins are public in a real install).
  settingsRepo(db).set(DEMO_SETTINGS_KEY, { clubId: event.clubId });
  eventsRepo(db).setLive(event.id);
  const keeper = await loginAs('keeper');
  assert.equal((await keeper.get('/hardware')).status, 403);
  assert.equal((await keeper.put('/hardware', SETTINGS)).status, 403);
  assert.equal((await (await loginAs('owner')).get('/hardware')).status, 200);
  assert.equal((await apiClient(url).get('/hardware')).status, 401);
});

const SETTINGS = {
  enabled: true,
  port: '/dev/axtime-test-no-such-port',
  interface: 'jacircuits-chrono',
  recordRaw: false,
  display: 'ra6x80',
};

test('hardware status and settings: who may, and what is checked', async (t) => {
  const { url, loginAs, goLive } = await setup(t);
  assert.equal((await apiClient(url).get('/hardware')).status, 401);
  const keeper = await loginAs('keeper');
  // No live event: only the owner may touch the install's timer.
  assert.equal((await keeper.get('/hardware')).status, 403);
  const owner = await loginAs('owner');
  const first = await owner.get('/hardware');
  assert.equal(first.status, 200);
  assert.equal(first.body.status.state, 'disabled');
  assert.equal(first.body.live, null);

  goLive();
  assert.equal((await keeper.get('/hardware')).status, 200);
  assert.equal((await (await loginAs('queuer')).put('/hardware', SETTINGS)).status, 403);
  assert.equal((await (await loginAs('away')).put('/hardware', SETTINGS)).status, 403);

  const bad = await keeper.put('/hardware', { ...SETTINGS, interface: 'farmtek' });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.error.fields.interface);
  assert.equal((await keeper.put('/hardware', { ...SETTINGS, extra: 1 })).status, 400);
  const badDisplay = await keeper.put('/hardware', { ...SETTINGS, display: 'daktronics' });
  assert.equal(badDisplay.status, 400);
  assert.ok(badDisplay.body.error.fields.display);
  // A page from before the scoreboard setting leaves it out: saved as no scoreboard.
  const { display: _display, ...older } = SETTINGS;
  const olderSaved = await keeper.put('/hardware', older);
  assert.equal(olderSaved.status, 200, JSON.stringify(olderSaved.body));
  assert.equal(olderSaved.body.status.settings.display, '');

  const saved = await keeper.put('/hardware', SETTINGS);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.status.settings, SETTINGS);
  // The port doesn't exist, so it keeps trying and says why.
  assert.equal(saved.body.status.state, 'reconnecting');
  assert.match(saved.body.status.error, /not found|Could not open|Serial support/);

  const stopped = await keeper.post('/hardware/stop');
  assert.equal(stopped.body.status.state, 'stopped');
  assert.equal((await keeper.post('/hardware/stop', { now: true })).status, 400);

  const ports = await keeper.get('/hardware/ports');
  assert.equal(ports.status, 200);
  assert.ok(Array.isArray(ports.body.ports));
  assert.equal((await keeper.get('/hardware/battery')).body.battery, null);
});

test('operator resets: permission, validation, and they reach the timer', async (t) => {
  const { loginAs, goLive } = await setup(t);
  goLive();
  const keeper = await loginAs('keeper');
  const queuer = await loginAs('queuer');
  for (const route of ['start', 'restart', 'reset-start', 'reset-finish', 'reset-all']) {
    assert.equal((await queuer.post(`/hardware/${route}`)).status, 403, route);
    assert.equal((await keeper.post(`/hardware/${route}`, { x: 1 })).status, 400, route);
    const res = await keeper.post(`/hardware/${route}`);
    assert.equal(res.status, 200, route);
  }
  const { body } = await keeper.get('/hardware');
  assert.ok(body.status.log.some((/** @type {any} */ l) => /Cars on course cleared/.test(l.text)));
});

test('replay plays a capture from the captures folder into the live event', async (t) => {
  const { url, db, event, dataDir, loginAs, goLive } = await setup(t);
  const keeper = await loginAs('keeper');
  const captures = path.join(dataDir, 'captures');
  mkdirSync(captures, { recursive: true });
  copyFileSync(FIXTURE, path.join(captures, 'ten-runs.axtcap'));

  const list = await keeper.get('/hardware/captures');
  // No live event yet: owner only.
  assert.equal(list.status, 403);
  goLive();
  const items = (await keeper.get('/hardware/captures')).body.items;
  assert.deepEqual(
    items.map((/** @type {any} */ i) => i.name),
    ['ten-runs.axtcap'],
  );
  const download = await fetch(`${url}/api/v1/hardware/captures/ten-runs.axtcap`, {
    headers: { cookie: String(keeper.cookie) },
  });
  assert.equal(download.status, 200);
  assert.match(await download.text(), /"derived":true/);
  const missing = await fetch(`${url}/api/v1/hardware/captures/nope.axtcap`, {
    headers: { cookie: String(keeper.cookie) },
  });
  assert.equal(missing.status, 404);

  for (let i = 1; i <= 10; i++) {
    const id = aParticipant(db, event.id, { carNumber: String(i) });
    assert.equal(
      (await keeper.post(`/events/${event.id}/queue`, { participantId: id })).status,
      201,
    );
  }
  assert.equal(
    (await keeper.post('/hardware/replay', { file: '../x.axtcap', speed: 1 })).status,
    400,
  );
  assert.equal(
    (await keeper.post('/hardware/replay', { file: 'gone.axtcap', speed: 1 })).status,
    404,
  );
  assert.equal(
    (await keeper.post('/hardware/replay', { file: 'ten-runs.axtcap', speed: 2 })).status,
    400,
  );
  assert.equal(
    (
      await (
        await loginAs('queuer')
      ).post('/hardware/replay', { file: 'ten-runs.axtcap', speed: 'instant' })
    ).status,
    403,
  );
  const started = await keeper.post('/hardware/replay', {
    file: 'ten-runs.axtcap',
    speed: 'instant',
  });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.status.state, 'replaying');

  for (let i = 0; i < 100; i++) {
    const { body } = await keeper.get('/hardware');
    if (body.status.state !== 'replaying') break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const finished = runsRepo(db)
    .listByEvent(event.id)
    .filter((r) => r.status === 'F')
    .map((r) => r.rawMs);
  assert.equal(finished.length, 10);
  assert.equal(finished[0], 45123);
});
