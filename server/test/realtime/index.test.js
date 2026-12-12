// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { hashPassword } from '../../src/auth/password.js';
import { sessionStore, tokenToId } from '../../src/auth/sessions.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { EVENTS, STREAMS } from '../../src/realtime/events.js';
import { connectStatusWatcher, isSameOrigin } from '../../src/realtime/index.js';
import { VERSION } from '../../src/version.js';
import {
  aClub,
  anEvent,
  aParticipant,
  aSeason,
  aUser,
  someClasses,
  TEST_HASH_PARAMS,
} from '../builders.js';
import { apiClient } from '../helpers/client.js';
import { startTestServer } from '../helpers/server.js';

/** @param {import('node:test').TestContext} t */
const start = (t) => startTestServer(t);

/**
 * @param {import('node:test').TestContext} t
 * @param {string} url
 * @param {Partial<import('socket.io-client').ManagerOptions & import('socket.io-client').SocketOptions>} [options]
 */
function client(t, url, options = {}) {
  const socket = connect(url, { transports: ['websocket'], reconnection: false, ...options });
  t.after(() => socket.close());
  return socket;
}

/**
 * Resolve with the arguments of the next `event` on a socket.io client socket.
 * @param {import('socket.io-client').Socket} socket
 * @param {string} event
 * @returns {Promise<any[]>}
 */
function waitFor(socket, event) {
  return new Promise((resolve) => socket.once(event, (...args) => resolve(args)));
}

test('a client connects and receives system:hello with the server version', async (t) => {
  const { url } = await start(t);
  const socket = client(t, url);
  const [hello] = await waitFor(socket, EVENTS.SYSTEM_HELLO);
  assert.equal(hello.version, VERSION);
  assert.equal(typeof hello.serverTime, 'number');
});

test('system:hello carries the connect info: live event and its live sync status', async (t) => {
  const { url, running } = await start(t);
  const club = aClub(running.db);
  const season = aSeason(running.db, club.id);
  const event = anEvent(running.db, { clubId: club.id, seasonId: season.id });
  eventsRepo(running.db).setLive(event.id);
  const socket = client(t, url);
  const [hello] = await waitFor(socket, EVENTS.SYSTEM_HELLO);
  assert.equal(hello.connect.app, 'axtime-rm');
  assert.equal(hello.connect.version, VERSION);
  assert.equal(hello.connect.liveEvent.id, event.id);
  assert.equal(hello.connect.liveEvent.liveSync.status, 'off');
});

test('connectStatusWatcher sends system:status only when the connect info changes', () => {
  /** @type {unknown[][]} */
  const sent = [];
  let info = { app: 'axtime-rm', version: '3', api: '/api/v1', capabilities: [], liveEvent: null };
  const watcher = connectStatusWatcher({
    io: /** @type {any} */ ({ emit: (/** @type {unknown[]} */ ...args) => sent.push(args) }),
    connectInfo: () => /** @type {any} */ (info),
  });
  assert.equal(watcher.check(), false);
  info = { ...info, liveEvent: /** @type {any} */ ({ id: 1 }) };
  assert.equal(watcher.check(), true);
  assert.equal(watcher.check(), false);
  assert.deepEqual(sent, [[EVENTS.SYSTEM_STATUS, info]]);
});

test('system:ping is acknowledged with the server time', async (t) => {
  const { url } = await start(t);
  const socket = client(t, url);
  await waitFor(socket, 'connect');
  const reply = await socket.timeout(2000).emitWithAck(EVENTS.SYSTEM_PING);
  assert.equal(typeof reply.serverTime, 'number');
});

test('the HTTP long-polling transport works too (for networks that block WebSockets)', async (t) => {
  const { url } = await start(t);
  const socket = client(t, url, { transports: ['polling'] });
  const [hello] = await waitFor(socket, EVENTS.SYSTEM_HELLO);
  assert.equal(hello.version, VERSION);
});

test('connections from another site are refused', async (t) => {
  const { url } = await start(t);
  const socket = client(t, url, {
    transports: ['polling'],
    extraHeaders: { origin: 'http://evil.example' },
  });
  const [err] = await waitFor(socket, 'connect_error');
  assert.ok(err instanceof Error);
});

test('stopping the server disconnects clients', async (t) => {
  const { running, url } = await start(t);
  const socket = client(t, url);
  await waitFor(socket, 'connect');
  const disconnected = waitFor(socket, 'disconnect');
  await running.stop();
  await disconnected;
});

test('isSameOrigin compares the Origin header with Host', () => {
  /** @param {Record<string, string>} headers */
  const req = (headers) => /** @type {any} */ ({ headers });
  assert.equal(isSameOrigin(req({ host: '192.168.1.5:3000' })), true);
  assert.equal(
    isSameOrigin(req({ host: '192.168.1.5:3000', origin: 'http://192.168.1.5:3000' })),
    true,
  );
  assert.equal(isSameOrigin(req({ host: '192.168.1.5:3000', origin: 'http://other:3000' })), false);
  assert.equal(isSameOrigin(req({ host: 'a', origin: 'not a url' })), false);
});

/**
 * Log in through the API and return the session cookie, for socket handshakes.
 * @param {string} url
 * @param {import('../../src/db/sqlite.js').Db} db
 * @param {{ role: string, clubId: number | null }} user
 */
async function cookieFor(url, db, { role, clubId }) {
  const username = `rt-${role}-${clubId}`;
  aUser(db, {
    clubId,
    username,
    role,
    passwordHash: await hashPassword('a long test password', TEST_HASH_PARAMS),
  });
  const api = apiClient(url);
  await api.post('/auth/login', { username, password: 'a long test password' });
  return /** @type {string} */ (api.cookie);
}

/** @param {import('node:test').TestContext} t */
async function regSetup(t) {
  const { url, running } = await start(t);
  const { db } = running;
  const club = aClub(db);
  const season = aSeason(db, club.id);
  someClasses(db, season.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const regCookie = await cookieFor(url, db, { role: 'registrar', clubId: club.id });
  const reg = apiClient(url);
  await reg.post('/auth/login', {
    username: `rt-registrar-${club.id}`,
    password: 'a long test password',
  });
  return { url, db, club, event, regCookie, reg };
}

test('joining the reg stream needs a registration permission', async (t) => {
  const { url, db, club, event } = await regSetup(t);
  const anonymous = client(t, url);
  await waitFor(anonymous, 'connect');
  const refused = await anonymous.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  assert.deepEqual(refused, { ok: false, error: 'unauthorized' });

  const queuer = client(t, url, {
    extraHeaders: { cookie: await cookieFor(url, db, { role: 'car_queuer', clubId: club.id }) },
  });
  await waitFor(queuer, 'connect');
  const forbidden = await queuer.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  assert.deepEqual(forbidden, { ok: false, error: 'forbidden' });

  const unknown = await queuer.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: 'nope',
  });
  assert.equal(unknown.ok, false);
});

test('a registration change reaches a second connected client', async (t) => {
  const { url, event, regCookie, reg } = await regSetup(t);
  const tablet = client(t, url, { extraHeaders: { cookie: regCookie } });
  await waitFor(tablet, 'connect');
  const init = waitFor(tablet, EVENTS.REG_INIT);
  const joined = await tablet.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  assert.equal(joined.ok, true);
  assert.equal(joined.upToDate, false);
  const [snapshot] = await init;
  assert.deepEqual(snapshot.items, []);
  assert.deepEqual(snapshot.workers, [], 'worker check-ins share the stream (P3.7)');
  assert.equal(snapshot.seq, joined.seq);

  const upsert = waitFor(tablet, EVENTS.REG_UPSERT);
  const created = await reg.post(`/events/${event.id}/participants`, {
    firstName: 'Ada',
    lastName: 'Tester',
    carNumber: '12',
    className: 'SS',
  });
  assert.equal(created.status, 201);
  const [message] = await upsert;
  assert.equal(message.eventId, event.id);
  assert.equal(message.seq, joined.seq + 1);
  assert.equal(message.participant.id, created.body.participant.id);

  const removed = waitFor(tablet, EVENTS.REG_REMOVE);
  await reg.del(`/participants/${created.body.participant.id}`);
  const [gone] = await removed;
  assert.deepEqual(gone, {
    eventId: event.id,
    seq: joined.seq + 2,
    id: created.body.participant.id,
  });
});

test('rejoining with the current seq skips the snapshot; a stale seq gets one', async (t) => {
  const { url, event, regCookie, reg } = await regSetup(t);
  const first = client(t, url, { extraHeaders: { cookie: regCookie } });
  await waitFor(first, 'connect');
  const { seq } = await first.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });

  const fresh = client(t, url, { extraHeaders: { cookie: regCookie } });
  await waitFor(fresh, 'connect');
  const upToDate = await fresh.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
    seq,
  });
  assert.equal(upToDate.upToDate, true);

  // A change happens while this client is away.
  await reg.post(`/events/${event.id}/participants`, {
    firstName: 'Bo',
    lastName: 'Tester',
    carNumber: '3',
    className: 'STR',
  });
  const stale = client(t, url, { extraHeaders: { cookie: regCookie } });
  await waitFor(stale, 'connect');
  const init = waitFor(stale, EVENTS.REG_INIT);
  const rejoined = await stale.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
    seq,
  });
  assert.equal(rejoined.upToDate, false);
  assert.equal(rejoined.seq, seq + 1);
  const [snapshot] = await init;
  assert.equal(snapshot.items.length, 1);
  assert.equal(snapshot.items[0].carNumber, '3');
});

test('an import sends one fresh reg snapshot', async (t) => {
  const { url, event, regCookie, reg } = await regSetup(t);
  const tablet = client(t, url, { extraHeaders: { cookie: regCookie } });
  await waitFor(tablet, 'connect');
  const first = waitFor(tablet, EVENTS.REG_INIT);
  const joined = await tablet.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  await first;
  const snapshot = waitFor(tablet, EVENTS.REG_INIT);
  const res = await reg.post(`/events/${event.id}/participants/import?mode=apply`, {
    csv: 'First,Last,Number,Class\nAda,Tester,12,SS\nBo,Tester,13,STR\n',
  });
  assert.equal(res.status, 200);
  const [message] = await snapshot;
  assert.equal(message.seq, joined.seq + 1);
  assert.equal(message.items.length, 2);
});

test('a role sign-in past its 12 hours is cut off an open stream', async (t) => {
  const { url, db, event, reg } = await regSetup(t);
  const admin = apiClient(url);
  const passwordHash = await hashPassword('a long test password', TEST_HASH_PARAMS);
  aUser(db, { clubId: event.clubId, username: 'rt-pins', role: 'event_admin', passwordHash });
  await admin.post('/auth/login', { username: 'rt-pins', password: 'a long test password' });
  const made = await admin.post(`/events/${event.id}/worker-pins`, {
    roles: ['registrar'],
    expiresAt: Date.now() + 2 * 24 * 60 * 60 * 1000,
  });
  const phone = apiClient(url);
  const login = await phone.post(`/events/${event.id}/worker-login`, {
    role: 'registrar',
    pin: made.body.items[0].pin,
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const tablet = client(t, url, { extraHeaders: { cookie } });
  await waitFor(tablet, 'connect');
  const joined = await tablet.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  assert.equal(joined.ok, true);

  // Signed in 12 hours ago (moving sign-in back stands in for waiting).
  db.prepare('UPDATE sessions SET created_at = created_at - ? WHERE event_id = ?').run(
    12 * 60 * 60 * 1000,
    event.id,
  );
  const closed = waitFor(tablet, EVENTS.STREAM_CLOSED);
  const created = await reg.post(`/events/${event.id}/participants`, {
    firstName: 'Cy',
    lastName: 'Tester',
    carNumber: '9',
    className: 'SS',
  });
  assert.equal(created.status, 201);
  const [message] = await closed;
  assert.deepEqual(message, { eventId: event.id, stream: STREAMS.REG, error: 'unauthorized' });
  const rejoin = await tablet.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  assert.deepEqual(rejoin, { ok: false, error: 'unauthorized' });
});

test('inherited property names are unknown streams, not a crash', async (t) => {
  const { url, event } = await regSetup(t);
  const anonymous = client(t, url);
  await waitFor(anonymous, 'connect');
  for (const stream of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    const reply = await anonymous.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
      eventId: event.id,
      stream,
    });
    assert.deepEqual(reply, { ok: false, error: 'not_found' }, stream);
  }
  // Still serving.
  const pong = await anonymous.timeout(2000).emitWithAck(EVENTS.SYSTEM_PING);
  assert.equal(typeof pong.serverTime, 'number');
});

test('a revoked session stops getting registration updates', async (t) => {
  const { url, db, event, regCookie, reg } = await regSetup(t);
  const tablet = client(t, url, { extraHeaders: { cookie: regCookie } });
  await waitFor(tablet, 'connect');
  const joined = await tablet.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  assert.equal(joined.ok, true);
  /** @type {string[]} */
  const got = [];
  tablet.on(EVENTS.REG_UPSERT, () => got.push('upsert'));

  // Logged out elsewhere (or expired, or the user was disabled): the session row is gone.
  sessionStore(db).destroy(tokenToId(regCookie.split('=')[1]));
  const closed = waitFor(tablet, EVENTS.STREAM_CLOSED);
  const created = await reg.post(`/events/${event.id}/participants`, {
    firstName: 'Cy',
    lastName: 'Tester',
    carNumber: '9',
    className: 'SS',
  });
  assert.equal(created.status, 201);
  const [message] = await closed;
  assert.deepEqual(message, { eventId: event.id, stream: STREAMS.REG, error: 'unauthorized' });

  // Out of the room for good: the next change doesn't arrive either.
  await reg.post(`/events/${event.id}/participants`, {
    firstName: 'Di',
    lastName: 'Tester',
    carNumber: '10',
    className: 'SS',
  });
  const pong = await tablet.timeout(2000).emitWithAck(EVENTS.SYSTEM_PING);
  assert.equal(typeof pong.serverTime, 'number');
  assert.deepEqual(got, []);
});

test('a refused rejoin also ends the earlier subscription', async (t) => {
  const { url, db, club, event, reg } = await regSetup(t);
  const tabletCookie = await cookieFor(url, db, { role: 'tech_inspector', clubId: club.id });
  const tablet = client(t, url, { extraHeaders: { cookie: tabletCookie } });
  await waitFor(tablet, 'connect');
  const joined = await tablet.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  assert.equal(joined.ok, true);
  sessionStore(db).destroy(tokenToId(tabletCookie.split('=')[1]));
  const refused = await tablet.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.REG,
  });
  assert.deepEqual(refused, { ok: false, error: 'unauthorized' });
  /** @type {string[]} */
  const got = [];
  tablet.on(EVENTS.REG_UPSERT, () => got.push('upsert'));
  tablet.on(EVENTS.STREAM_CLOSED, () => got.push('closed'));
  await reg.post(`/events/${event.id}/participants`, {
    firstName: 'Ed',
    lastName: 'Tester',
    carNumber: '11',
    className: 'SS',
  });
  const pong = await tablet.timeout(2000).emitWithAck(EVENTS.SYSTEM_PING);
  assert.equal(typeof pong.serverTime, 'number');
  assert.deepEqual(got, []);
});

test('timing streams: queue, chrono, runs and results are public, changes arrive live', async (t) => {
  const { url, running } = await start(t);
  const { db, timing } = running;
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const driver = aParticipant(db, event.id, { carNumber: '7' });

  const phone = client(t, url);
  await waitFor(phone, 'connect');
  // The announcer and displays (P6.3, P6.4) show who is queued and on course to anyone.
  const publicQueue = waitFor(phone, EVENTS.QUEUE_INIT);
  const queueForAnyone = await phone.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.QUEUE,
  });
  assert.equal(queueForAnyone.ok, true);
  assert.deepEqual((await publicQueue)[0].items, []);
  const publicChrono = waitFor(phone, EVENTS.CHRONO_STATE);
  const chronoForAnyone = await phone.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.CHRONO,
  });
  assert.equal(chronoForAnyone.ok, true);
  assert.deepEqual((await publicChrono)[0].onCourse, []);
  const runsInit = waitFor(phone, EVENTS.RUNS_INIT);
  const runsJoined = await phone.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.RUNS,
  });
  assert.equal(runsJoined.ok, true);
  assert.deepEqual((await runsInit)[0].items, []);
  const resultsInit = waitFor(phone, EVENTS.RESULTS_INIT);
  await phone.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.RESULTS,
  });
  assert.equal((await resultsInit)[0].items.length, 1);

  const queuer = client(t, url, {
    extraHeaders: { cookie: await cookieFor(url, db, { role: 'car_queuer', clubId: club.id }) },
  });
  await waitFor(queuer, 'connect');
  const queueInit = waitFor(queuer, EVENTS.QUEUE_INIT);
  const queueJoined = await queuer.timeout(2000).emitWithAck(EVENTS.STREAM_JOIN, {
    eventId: event.id,
    stream: STREAMS.QUEUE,
  });
  assert.equal(queueJoined.ok, true);
  assert.deepEqual((await queueInit)[0].items, []);

  const queued = waitFor(queuer, EVENTS.QUEUE_UPDATE);
  timing.apply(event.id, 'queueAdd', { participantId: driver, session: 1 }, { actor: 'test' });
  const [queueMessage] = await queued;
  assert.equal(queueMessage.seq, queueJoined.seq + 1);
  assert.equal(queueMessage.items[0].driver.carNumber, '7');

  const upsert = waitFor(phone, EVENTS.RUNS_UPSERT);
  // Queuing may already have sent a stats-only update; wait for the one with the new time.
  const update = new Promise((resolve) => {
    /** @param {any} message */
    const listener = (message) => {
      if (message.items.length === 0) return;
      phone.off(EVENTS.RESULTS_UPDATE, listener);
      resolve(message);
    };
    phone.on(EVENTS.RESULTS_UPDATE, listener);
  });
  timing.apply(event.id, 'finishNext', { rawMs: 45000 }, { actor: 'test' });
  const [runMessage] = await upsert;
  assert.equal(runMessage.seq, runsJoined.seq + 1);
  assert.equal(runMessage.items[0].rawMs, 45000);
  assert.equal(/** @type {any} */ (await update).items[0].bestMs, 45000);
});
