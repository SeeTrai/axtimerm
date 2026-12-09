// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { hashPassword } from '../../src/auth/password.js';
import { clubsRepo } from '../../src/db/repos/clubs.js';
import { createHub } from '../../src/realtime/hub.js';
import { createDemoService, DEMO_PASSWORD } from '../../src/services/demo.js';
import { createDemoTimer } from '../../src/services/demoTimer.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { testDb } from '../helpers/db.js';
import { listen } from '../helpers/http.js';
import { memoryLogger } from '../helpers/log.js';

const PASSWORD = 'a long test password';

/**
 * @param {import('node:test').TestContext} t
 * @param {{ backups?: any, pause?: () => Promise<void> }} [options]
 */
async function setup(t, { backups, pause = async () => {} } = {}) {
  const db = testDb(t, { clock: Date.now });
  const hub = createHub();
  const timing = createTimingService({ db, hub });
  const demo = createDemoService({
    db,
    timing,
    hashParams: TEST_HASH_PARAMS,
    members: 30,
    pause,
  });
  /** @type {Set<unknown>} */
  const handles = new Set();
  const demoTimer = createDemoTimer({
    db,
    timing,
    demoClubId: () => demo.status()?.clubId ?? null,
    // Nothing fires on its own during a request test; the timer service has its own tests.
    timers: {
      setTimeout: () => {
        const handle = {};
        handles.add(handle);
        return handle;
      },
      clearTimeout: (handle) => handles.delete(handle),
    },
  });
  const app = createApp({
    log: memoryLogger(),
    version: 'test',
    db,
    hub,
    timing,
    demo,
    demoTimer,
    backups,
  });
  const url = await listen(t, app);
  const real = aClub(db, { shortName: 'real' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  aUser(db, { clubId: null, username: 'owner', role: 'owner', passwordHash });
  aUser(db, { clubId: real.id, username: 'admin', role: 'club_admin', passwordHash });
  /** @param {string} username @param {string} [password] */
  const loginAs = async (username, password = PASSWORD) => {
    const api = apiClient(url);
    const res = await api.post('/auth/login', { username, password });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return api;
  };
  return { db, url, loginAs, demoTimer };
}

test('GET /demo is public and lists the logins only for the owner', async (t) => {
  const { url, loginAs } = await setup(t);
  const anon = apiClient(url);
  const none = await anon.get('/demo');
  assert.equal(none.status, 200);
  assert.equal(none.body.demo, null);
  assert.equal(none.body.timer.running, false);

  const owner = await loginAs('owner');
  assert.equal((await owner.post('/demo', { today: '2026-06-13' })).status, 201);
  const pub = await anon.get('/demo');
  assert.equal(pub.body.demo.shortName, 'demo');
  assert.equal(pub.body.logins, undefined);
  assert.equal(pub.body.pins, undefined);
  const mine = await owner.get('/demo');
  assert.equal(mine.body.password, DEMO_PASSWORD);
  assert.ok(mine.body.logins.some((/** @type {any} */ l) => l.username === 'demo-admin'));
  assert.equal(mine.body.pins.length, 6);
  // Another club's admin sees no demo logins.
  const admin = await loginAs('admin');
  assert.equal((await admin.get('/demo')).body.logins, undefined);
  // The demo club's own admin does, and can sign in with the demo password.
  const demoAdmin = await loginAs('demo-admin', DEMO_PASSWORD);
  assert.ok((await demoAdmin.get('/demo')).body.logins);
});

test('POST /demo: owner only, validated, added once', async (t) => {
  const { url, loginAs, db } = await setup(t);
  assert.equal((await apiClient(url).post('/demo', {})).status, 401);
  const admin = await loginAs('admin');
  assert.equal((await admin.post('/demo', {})).status, 403);
  const owner = await loginAs('owner');
  const bad = await owner.post('/demo', { today: 'tomorrow' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'validation');
  assert.equal((await owner.post('/demo', { extra: true })).status, 400);

  const added = await owner.post('/demo', { today: '2026-06-13' });
  assert.equal(added.status, 201);
  assert.match(added.body.message, /Added "Demo Autocross Club"/);
  assert.ok(added.body.demo.todayEventId);
  const again = await owner.post('/demo', {});
  assert.equal(again.status, 200);
  assert.match(again.body.message, /already a demo club/);
  assert.equal(clubsRepo(db).count(), 2);
});

test('POST /demo refuses when a real club is called "demo"', async (t) => {
  const { loginAs, db } = await setup(t);
  aClub(db, { shortName: 'demo' });
  const owner = await loginAs('owner');
  const res = await owner.post('/demo', {});
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /short name/);
});

test('DELETE /demo: owner only, removes only the demo club', async (t) => {
  const { url, loginAs, db } = await setup(t);
  const owner = await loginAs('owner');
  assert.equal((await owner.del('/demo')).status, 404);
  await owner.post('/demo', {});
  assert.equal((await apiClient(url).del('/demo')).status, 401);
  assert.equal((await (await loginAs('admin')).del('/demo')).status, 403);
  // The demo club's own admin can't remove it either: only the install owner adds and removes.
  assert.equal((await (await loginAs('demo-admin', DEMO_PASSWORD)).del('/demo')).status, 403);
  const removed = await owner.del('/demo');
  assert.equal(removed.status, 200);
  assert.equal(removed.body.demo, null);
  assert.deepEqual(
    clubsRepo(db)
      .list()
      .map((c) => c.shortName),
    ['real'],
  );
});

test('PUT /demo/timer: the demo club’s time keepers start and stop it', async (t) => {
  const { loginAs, demoTimer } = await setup(t);
  const owner = await loginAs('owner');
  assert.equal((await owner.put('/demo/timer', { running: true })).status, 404);
  await owner.post('/demo', {});

  const admin = await loginAs('admin');
  assert.equal((await admin.put('/demo/timer', { running: true })).status, 403);
  const queuer = await loginAs('demo-queuer', DEMO_PASSWORD);
  assert.equal((await queuer.put('/demo/timer', { running: true })).status, 403);

  const keeper = await loginAs('demo-timekeeper', DEMO_PASSWORD);
  assert.equal((await keeper.put('/demo/timer', { running: 'yes' })).status, 400);
  assert.equal((await keeper.put('/demo/timer', { running: true, speed: 3 })).status, 400);
  const started = await keeper.put('/demo/timer', { running: true, speed: 2 });
  assert.equal(started.status, 200);
  assert.deepEqual(
    { running: started.body.timer.running, speed: started.body.timer.speed },
    { running: true, speed: 2 },
  );
  assert.equal(demoTimer.status().running, true);
  const stopped = await keeper.put('/demo/timer', { running: false });
  assert.equal(stopped.body.timer.running, false);

  // Removing the demo stops the timer.
  await keeper.put('/demo/timer', { running: true });
  await owner.del('/demo');
  assert.equal(demoTimer.status().running, false);
});

test('a backup restore waits until the demo is fully added', async (t) => {
  let held = 0;
  /** @type {number[]} */
  const seen = [];
  const backups = {
    restoring: false,
    holdRequest: () => {
      held++;
      let done = false;
      return () => {
        if (!done) held--;
        done = true;
      };
    },
  };
  const { loginAs } = await setup(t, {
    backups,
    pause: async () => {
      seen.push(held);
    },
  });
  const owner = await loginAs('owner');
  assert.equal((await owner.post('/demo', {})).status, 201);
  // Held by the route itself, not only by the request (which a closed tab would end).
  assert.ok(seen.length > 0 && seen.every((n) => n >= 2), JSON.stringify(seen.slice(0, 5)));
  assert.equal(held, 0);
});
