// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { hashPassword } from '../../src/auth/password.js';
import { EVENTS, STREAMS } from '../../src/realtime/events.js';
import { aClub, anEvent, aParticipant, aSeason, aUser, TEST_HASH_PARAMS } from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

const PASSWORD = 'a long test password';

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  // The permission matrix logs in as every role, more often a minute than the login limit allows
  // one address (auth/rateLimit.js has its own tests).
  const { url, running } = await startTestServer(t, { env: { AXTIME_RATE_LIMIT: '0' } });
  const { db } = running;
  const club = aClub(db);
  const other = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const ada = aParticipant(db, event.id, { carNumber: '1' });
  const bea = aParticipant(db, event.id, { carNumber: '2' });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
    ['queuer', 'car_queuer', club.id],
    ['keeper', 'time_keeper', club.id],
    ['cones', 'cone_counter', club.id],
    ['reg', 'registrar', club.id],
    ['admin', 'event_admin', club.id],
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
  const keeper = await loginAs('keeper');
  /** Queue cars by number and return their run ids. @param {string[]} cars */
  const queue = async (...cars) => {
    const ids = [];
    for (const carNumber of cars) {
      const res = await keeper.post(`/events/${event.id}/queue`, { carNumber });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      ids.push(res.body.runId);
    }
    return ids;
  };
  return { url, db, event, ids: { ada, bea }, loginAs, keeper, queue };
}

test('queueing: permissions, validation, by number, by entry, unknown car, conflicts', async (t) => {
  const { url, event, ids, loginAs } = await setup(t);
  const path = `/events/${event.id}/queue`;
  assert.equal((await apiClient(url).post(path, { carNumber: '1' })).status, 401);
  assert.equal((await (await loginAs('reg')).post(path, { carNumber: '1' })).status, 403);
  assert.equal((await (await loginAs('away')).post(path, { carNumber: '1' })).status, 403);

  const queuer = await loginAs('queuer');
  assert.equal((await queuer.post(path, {})).status, 400);
  assert.equal((await queuer.post(path, { carNumber: '' })).status, 400);
  const first = await queuer.post(path, { carNumber: '1' });
  assert.equal(first.status, 201);
  assert.ok(first.body.runId > 0);
  assert.equal((await queuer.post(path, { carNumber: '1' })).status, 409, 'already queued');
  assert.equal((await queuer.post(path, { carNumber: '99' })).status, 404);
  const front = await queuer.post(path, { participantId: ids.bea, afterRunId: 0 });
  assert.equal(front.status, 201);
  const unknown = await queuer.post(path, { unknown: true });
  assert.equal(unknown.status, 201);
  assert.ok(unknown.body.participantId > 0);

  const list = await apiClient(url).get(`/events/${event.id}/runs?status=Q`);
  assert.equal(list.status, 200, 'the run list is public');
  assert.deepEqual(
    list.body.items.map((/** @type {any} */ r) => r.participantId),
    [ids.bea, ids.ada, unknown.body.participantId],
  );
});

test('reorder and remove: stale lists are refused', async (t) => {
  const { event, loginAs, queue } = await setup(t);
  const [a, b] = await queue('1', '2');
  const queuer = await loginAs('queuer');
  const order = `/events/${event.id}/queue/order`;
  const move = (/** @type {number[]} */ runIds, /** @type {number[]} */ fromRunIds) =>
    queuer.put(order, { runIds, fromRunIds });
  assert.equal(
    (await (await loginAs('cones')).put(order, { runIds: [b, a], fromRunIds: [a, b] })).status,
    403,
  );
  assert.equal((await queuer.put(order, { runIds: 'x', fromRunIds: [a, b] })).status, 400);
  assert.equal((await queuer.put(order, { runIds: [b, a] })).status, 400, 'the order seen');
  assert.equal((await move([b], [a, b])).status, 409);
  assert.equal((await move([b, a], [a, b])).status, 200);
  // A second screen that still saw [a, b] is refused instead of undoing the first move.
  assert.equal((await move([a, b], [a, b])).status, 409);
  assert.equal((await (await loginAs('reg')).del(`/runs/${a}/queue`)).status, 403);
  assert.equal((await queuer.del(`/runs/${a}/queue`)).status, 200);
  assert.equal((await queuer.del(`/runs/${a}/queue`)).status, 404);
});

test('every write route checks login, role, club and body', async (t) => {
  const { url, event, ids, loginAs, keeper, queue } = await setup(t);
  const [finished, queued] = await queue('1', '2');
  assert.equal((await keeper.post(`/events/${event.id}/finish`, { rawMs: 45000 })).status, 200);
  const e = `/events/${event.id}`;
  /** @type {[string, 'post' | 'put' | 'patch' | 'del', string, object, string, object | null][]} */
  const routes = [
    // method, path, a valid body, a role without the permission, an invalid body
    ['queue add', 'post', `${e}/queue`, { carNumber: '1' }, 'reg', {}],
    [
      'reorder',
      'put',
      `${e}/queue/order`,
      { runIds: [queued], fromRunIds: [queued] },
      'cones',
      { runIds: 'x' },
    ],
    ['unqueue', 'del', `/runs/${queued}/queue`, {}, 'reg', null],
    ['start', 'post', `${e}/start`, {}, 'queuer', { stamp: 5 }],
    ['finish', 'post', `${e}/finish`, { rawMs: 45000 }, 'queuer', { rawMs: -1 }],
    ['reset start', 'post', `${e}/reset-start`, {}, 'queuer', { now: true }],
    ['clear course', 'post', `${e}/clear-course`, {}, 'queuer', { all: 1 }],
    ['reset finish', 'post', `${e}/reset-finish`, {}, 'queuer', { runId: 1 }],
    ['recalc', 'post', `${e}/recalc`, {}, 'queuer', { full: true }],
    ['edit run', 'patch', `/runs/${finished}`, { rawMs: 45000 }, 'cones', {}],
    ['cones', 'put', `/runs/${finished}/cones`, { delta: 1 }, 'queuer', { delta: 2 }],
    ['left course', 'post', `/runs/${queued}/left-course`, {}, 'queuer', { penalty: 'off' }],
    [
      'swap driver',
      'post',
      `/runs/${finished}/swap-driver`,
      { participantId: ids.bea },
      'cones',
      {},
    ],
    [
      'move up',
      'post',
      `/runs/${finished}/change-time-move-up`,
      { rawMs: 1 },
      'cones',
      { rawMs: 'x' },
    ],
    ['delete run', 'del', `/runs/${finished}`, {}, 'cones', null],
  ];
  const anonymous = apiClient(url);
  const away = await loginAs('away');
  for (const [name, method, path, body, wrongRole, badBody] of routes) {
    assert.equal((await anonymous[method](path, body)).status, 401, `${name}: not logged in`);
    const wrong = await loginAs(wrongRole);
    assert.equal((await wrong[method](path, body)).status, 403, `${name}: ${wrongRole}`);
    assert.equal((await away[method](path, body)).status, 403, `${name}: another club`);
    if (badBody) {
      assert.equal((await keeper[method](path, badBody)).status, 400, `${name}: bad body`);
    }
  }
  assert.equal((await keeper.del(`/runs/${finished}?keepTimes=2`)).status, 400, 'bad query');
});

test('manual timer: start, finish (with or without a queued car), resets', async (t) => {
  const { event, loginAs, keeper, queue } = await setup(t);
  await queue('1');
  const queuer = await loginAs('queuer');
  assert.equal((await queuer.post(`/events/${event.id}/finish`, { rawMs: 45000 })).status, 403);
  assert.equal((await keeper.post(`/events/${event.id}/finish`, { rawMs: 45.5 })).status, 400);
  assert.equal((await keeper.post(`/events/${event.id}/finish`, { rawMs: -1 })).status, 400);
  assert.equal(
    (await keeper.post(`/events/${event.id}/finish`, {})).status,
    400,
    'no time and nobody on course',
  );
  assert.equal((await keeper.post(`/events/${event.id}/start`, {})).status, 200);
  const done = await keeper.post(`/events/${event.id}/finish`, { rawMs: 45000, splits: [20000] });
  assert.equal(done.status, 200);
  assert.ok(done.body.matchedRunId > 0);
  const extra = await keeper.post(`/events/${event.id}/finish`, { rawMs: 46000 });
  assert.equal(extra.body.matchedRunId, null);
  assert.match(extra.body.warning, /No car was queued/);

  const raw = await keeper.get(`/events/${event.id}/timer-events`);
  assert.deepEqual(
    raw.body.items.map((/** @type {any} */ e) => [e.kind, e.rawMs]),
    [
      ['start', null],
      ['finish', 45000],
      ['finish', 46000],
    ],
  );
  assert.equal((await queuer.get(`/events/${event.id}/timer-events`)).status, 403);

  assert.equal((await keeper.post(`/events/${event.id}/reset-start`, {})).status, 409);
  assert.equal((await keeper.post(`/events/${event.id}/reset-finish`, {})).status, 200);
  assert.equal((await keeper.post(`/events/${event.id}/clear-course`, {})).status, 200);
  assert.equal((await queuer.post(`/events/${event.id}/reset-finish`, {})).status, 403);
  assert.equal((await keeper.post(`/events/999999/reset-finish`, {})).status, 404);
});

test('left course: a DNF for the car, and its start comes off course', async (t) => {
  const { event, keeper, queue } = await setup(t);
  const [first, second] = await queue('1', '2');
  assert.equal((await keeper.post(`/runs/${second}/left-course`, {})).status, 409, 'not started');
  assert.equal((await keeper.post(`/events/${event.id}/start`, {})).status, 200);
  assert.equal((await keeper.post(`/events/${event.id}/start`, {})).status, 200);
  const res = await keeper.post(`/runs/${first}/left-course`, {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.courseIndex, 0);
  const run = await keeper.get(`/runs/${first}`);
  assert.deepEqual([run.body.run.status, run.body.run.penalty], ['F', 'dnf']);
  assert.equal((await keeper.post(`/runs/${first}/left-course`, {})).status, 409, 'finished');
  assert.equal((await keeper.post('/runs/999999/left-course', {})).status, 404);
  const raw = await keeper.get(`/events/${event.id}/timer-events`);
  assert.deepEqual(
    raw.body.items.map((/** @type {any} */ e) => e.kind),
    ['start', 'start', 'remove_start'],
  );
});

test('editing a run and cones', async (t) => {
  const { url, event, loginAs, keeper, queue } = await setup(t);
  const [run] = await queue('1');
  assert.equal((await (await loginAs('cones')).patch(`/runs/${run}`, { rawMs: 1 })).status, 403);
  assert.equal((await keeper.patch(`/runs/${run}`, {})).status, 400);
  assert.equal((await keeper.patch(`/runs/${run}`, { penalty: 'late' })).status, 400);
  assert.equal((await keeper.patch(`/runs/${run}`, { rawMs: 45000 })).status, 200);

  const cones = await loginAs('cones');
  assert.equal(
    (await (await loginAs('queuer')).put(`/runs/${run}/cones`, { delta: 1 })).status,
    403,
  );
  assert.equal((await cones.put(`/runs/${run}/cones`, { delta: 2 })).status, 400);
  assert.equal((await cones.put(`/runs/${run}/cones`, { station: 3, cones: 2 })).status, 200);
  assert.equal((await cones.put(`/runs/${run}/cones`, { delta: 1 })).status, 200);
  assert.equal((await cones.put('/runs/999999/cones', { delta: 1 })).status, 404);
  const [stored] = (await apiClient(url).get(`/events/${event.id}/runs`)).body.items;
  assert.deepEqual([stored.cones, stored.totalMs], [3, 51000]);
  // A penalty alone keeps the cones (the app's DNF / off course buttons).
  assert.equal((await cones.put(`/runs/${run}/cones`, { penalty: 'late' })).status, 400);
  assert.equal((await cones.put(`/runs/${run}/cones`, { penalty: 'dnf' })).status, 200);
  const [dnf] = (await apiClient(url).get(`/events/${event.id}/runs`)).body.items;
  assert.deepEqual([dnf.cones, dnf.penalty], [3, 'dnf']);
});

test('one run is public, with its cone hits', async (t) => {
  const { url, keeper, queue } = await setup(t);
  const [run] = await queue('1');
  await keeper.patch(`/runs/${run}`, { rawMs: 45000 });
  await keeper.put(`/runs/${run}/cones`, { station: 4, cones: 1 });
  const anyone = apiClient(url);
  const res = await anyone.get(`/runs/${run}`);
  assert.equal(res.status, 200);
  assert.deepEqual(
    [res.body.run.rawMs, res.body.run.cones, res.body.run.coneHits],
    [45000, 1, [{ station: 4, cones: 1 }]],
  );
  assert.equal((await anyone.get('/runs/999999')).status, 404);
  assert.equal((await anyone.get('/runs/abc')).status, 404);
});

test('fixes: swap driver, change time move up, delete (keeping times or not), recalc', async (t) => {
  const { url, event, ids, loginAs, keeper, queue } = await setup(t);
  const [r1, r2] = await queue('1', '2');
  await keeper.post(`/events/${event.id}/finish`, { rawMs: 41000 });
  await keeper.post(`/events/${event.id}/finish`, { rawMs: 42000 });
  const queuer = await loginAs('queuer');

  assert.equal(
    (await queuer.post(`/runs/${r1}/swap-driver`, { participantId: ids.bea })).status,
    403,
  );
  assert.equal((await keeper.post(`/runs/${r1}/swap-driver`, {})).status, 400);
  assert.equal(
    (await keeper.post(`/runs/${r1}/swap-driver`, { participantId: 999999 })).status,
    404,
  );

  assert.equal((await keeper.post(`/runs/${r1}/change-time-move-up`, { rawMs: 'x' })).status, 400);
  assert.equal(
    (await keeper.post(`/runs/${r1}/change-time-move-up`, { rawMs: 40000 })).status,
    200,
  );
  const times = (await apiClient(url).get(`/events/${event.id}/runs`)).body.items.map(
    (/** @type {any} */ r) => r.rawMs,
  );
  assert.deepEqual(times, [40000, 41000]);

  assert.equal((await queuer.del(`/runs/${r2}`)).status, 403);
  assert.equal((await keeper.del(`/runs/${r1}?keepTimes=2`)).status, 400);
  assert.equal((await keeper.del(`/runs/${r1}?keepTimes=1`)).status, 200);
  const after = (await apiClient(url).get(`/events/${event.id}/runs`)).body;
  assert.deepEqual(
    after.items.map((/** @type {any} */ r) => [r.id, r.rawMs]),
    [[r2, 40000]],
  );
  assert.equal((await keeper.del(`/runs/${r2}`)).status, 200);
  assert.equal((await keeper.post(`/events/${event.id}/recalc`, {})).status, 200);
  assert.equal((await queuer.post(`/events/${event.id}/recalc`, {})).status, 403);
});

test('the audit report needs audit.view and lists timing changes', async (t) => {
  const { event, loginAs, keeper, queue } = await setup(t);
  await queue('1');
  assert.equal((await keeper.get(`/events/${event.id}/audit`)).status, 403);
  const report = await (await loginAs('admin')).get(`/events/${event.id}/audit`);
  assert.equal(report.status, 200);
  assert.equal(report.body.items.at(-1).action, 'timing.queueAdd');
  assert.equal(report.body.items.at(-1).actor, 'keeper');
});

test('an API finish reaches a phone watching the runs stream', async (t) => {
  const { url, event, keeper, queue } = await setup(t);
  await queue('1');
  const phone = connect(url, { transports: ['websocket'], reconnection: false });
  t.after(() => phone.close());
  await new Promise((resolve) => phone.once('connect', () => resolve(undefined)));
  const init = new Promise((resolve) => phone.once(EVENTS.RUNS_INIT, resolve));
  const joined = await phone.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.RUNS,
  });
  await init;
  const upsert = new Promise((resolve) => phone.once(EVENTS.RUNS_UPSERT, resolve));
  assert.equal((await keeper.post(`/events/${event.id}/finish`, { rawMs: 45678 })).status, 200);
  const message = /** @type {any} */ (await upsert);
  assert.equal(message.seq, joined.seq + 1);
  assert.equal(message.items[0].rawMs, 45678);
});
