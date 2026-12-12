// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  sessionStore,
  TIME_KEEPER_SESSION_TTL_MS,
  TOUCH_INTERVAL_MS,
  tokenToId,
  USER_SESSION_TTL_MS,
  WORKER_SESSION_TTL_MS,
  workerSessionTtlMs,
} from '../../src/auth/sessions.js';
import { aClub, aUser } from '../builders.js';
import { testDb } from '../helpers/db.js';

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const clock = { now: 1_000_000 };
  const db = testDb(t, { clock: () => clock.now });
  const club = aClub(db);
  const user = aUser(db, { clubId: club.id, role: 'time_keeper' });
  return { clock, db, club, user, store: sessionStore(db) };
}

test('create returns a token whose hash is the stored id; load finds it', (t) => {
  const { store, user, club } = setup(t);
  const { token, session } = store.create({
    userId: user.id,
    role: 'time_keeper',
    clubId: club.id,
  });
  assert.equal(session.id, tokenToId(token));
  assert.notEqual(session.id, token);
  assert.ok(Buffer.from(token, 'base64url').length === 32);
  assert.deepEqual(store.load(token), session);
});

test('unknown, empty and expired tokens load as null; expired ones are deleted', (t) => {
  const { store, user, club, clock, db } = setup(t);
  assert.equal(store.load(null), null);
  assert.equal(store.load('nope'), null);
  const { token, session } = store.create({
    userId: user.id,
    role: 'time_keeper',
    clubId: club.id,
  });
  clock.now += USER_SESSION_TTL_MS;
  assert.equal(store.load(token), null);
  assert.equal(db.prepare('SELECT 1 FROM sessions WHERE id = ?').get(session.id), undefined);
});

test('user sessions slide, but only touch the row once a minute', (t) => {
  const { store, user, club, clock } = setup(t);
  const { token, session } = store.create({
    userId: user.id,
    role: 'time_keeper',
    clubId: club.id,
  });
  clock.now += TOUCH_INTERVAL_MS - 1;
  assert.equal(store.load(token)?.expiresAt, session.expiresAt, 'not touched yet');
  clock.now += 1;
  assert.equal(store.load(token)?.expiresAt, clock.now + USER_SESSION_TTL_MS);
  // Used every 13 days, it never expires.
  for (let i = 0; i < 5; i++) {
    clock.now += 13 * 24 * 60 * 60 * 1000;
    assert.ok(store.load(token), `day ${13 * (i + 1)}`);
  }
});

test('worker sessions keep their fixed end time', (t) => {
  const { store, club, clock } = setup(t);
  const end = clock.now + 8 * 60 * 60 * 1000;
  const { token } = store.create({
    userId: null,
    workerPinId: 3,
    role: 'cone_counter',
    clubId: club.id,
    eventId: 10,
    expiresAt: end,
  });
  clock.now += 2 * TOUCH_INTERVAL_MS;
  assert.equal(store.load(token)?.expiresAt, end);
  clock.now = end;
  assert.equal(store.load(token), null);
});

test('worker sessions end 12 hours after sign-in, the Time Keeper 24, or with the PIN', (t) => {
  const { store, club, clock } = setup(t);
  assert.equal(WORKER_SESSION_TTL_MS, 12 * 60 * 60 * 1000);
  assert.equal(TIME_KEEPER_SESSION_TTL_MS, 24 * 60 * 60 * 1000);
  const week = clock.now + 7 * 24 * 60 * 60 * 1000;
  const start = clock.now;
  /** @param {string} role @param {number} expiresAt */
  const signIn = (role, expiresAt) =>
    store.create({ userId: null, workerPinId: 3, role, clubId: club.id, eventId: 10, expiresAt });
  for (const [role, ttl] of /** @type {const} */ ([
    ['cone_counter', WORKER_SESSION_TTL_MS],
    ['registrar', WORKER_SESSION_TTL_MS],
    ['time_keeper', TIME_KEEPER_SESSION_TTL_MS],
  ])) {
    assert.equal(workerSessionTtlMs(role), ttl, role);
    clock.now = start;
    const { token, session } = signIn(role, week);
    assert.equal(session.expiresAt, start + ttl, `${role}: capped though the PIN lasts a week`);
    // Used all along, it still ends on time: worker sessions never slide.
    for (let t = start; t < start + ttl; t += 60 * 60 * 1000) {
      clock.now = t;
      assert.ok(store.load(token), `${role} at ${(t - start) / 3_600_000} h`);
    }
    clock.now = start + ttl - 1;
    assert.equal(store.load(token, { touch: false })?.expiresAt, start + ttl);
    clock.now = start + ttl;
    assert.equal(store.load(token), null, `${role} ends`);
  }
  // A PIN that ends sooner still wins.
  clock.now = start;
  const soon = start + 2 * 60 * 60 * 1000;
  assert.equal(signIn('time_keeper', soon).session.expiresAt, soon);
});

test('a worker session saved before the limit existed is capped from its sign-in', (t) => {
  const { db, store, club, clock } = setup(t);
  const start = clock.now;
  const { token, session } = store.create({
    userId: null,
    workerPinId: 3,
    role: 'car_queuer',
    clubId: club.id,
    eventId: 10,
    expiresAt: start + 60 * 60 * 1000,
  });
  // As an older version wrote it: ending with a week-long PIN.
  db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(
    start + 7 * 24 * 60 * 60 * 1000,
    session.id,
  );
  clock.now = start + WORKER_SESSION_TTL_MS - 1;
  assert.equal(store.load(token)?.expiresAt, start + WORKER_SESSION_TTL_MS);
  clock.now = start + WORKER_SESSION_TTL_MS;
  assert.equal(store.load(token), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n, 0, 'removed');
});

test('purgeExpired also removes old worker sessions past their sign-in limit', (t) => {
  const { db, store, club, clock } = setup(t);
  const start = clock.now;
  const week = start + 7 * 24 * 60 * 60 * 1000;
  for (const role of ['car_queuer', 'time_keeper']) {
    const { session } = store.create({
      userId: null,
      workerPinId: 3,
      role,
      clubId: club.id,
      eventId: 10,
      expiresAt: week,
    });
    db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(week, session.id);
  }
  const roles = () =>
    db
      .prepare('SELECT role FROM sessions ORDER BY role')
      .all()
      .map((r) => r.role);
  clock.now = start + WORKER_SESSION_TTL_MS;
  assert.equal(store.purgeExpired(), 1);
  assert.deepEqual(roles(), ['time_keeper']);
  clock.now = start + TIME_KEEPER_SESSION_TTL_MS;
  assert.equal(store.purgeExpired(), 1);
  assert.deepEqual(roles(), []);
});

test('a worker session says when the PIN, not the sign-in limit, ends it', (t) => {
  const { store, club, clock } = setup(t);
  /** @param {number} expiresAt */
  const signIn = (expiresAt) =>
    store.create({
      userId: null,
      workerPinId: 3,
      role: 'registrar',
      clubId: club.id,
      eventId: 10,
      expiresAt,
    });
  const byPin = signIn(clock.now + 60 * 60 * 1000);
  const byLimit = signIn(clock.now + 7 * 24 * 60 * 60 * 1000);
  assert.equal(byPin.session.endsWithPin, true);
  assert.equal(byLimit.session.endsWithPin, false);
  clock.now += 2 * TOUCH_INTERVAL_MS;
  assert.equal(store.load(byPin.token)?.endsWithPin, true);
  assert.equal(store.load(byLimit.token)?.endsWithPin, false);
  assert.equal(store.load(byLimit.token)?.endsWithPin, false, 'after the capped end was saved');
});

test('destroy, destroyForUser and purgeExpired', (t) => {
  const { store, user, club, clock } = setup(t);
  const a = store.create({ userId: user.id, role: 'time_keeper', clubId: club.id });
  const b = store.create({ userId: user.id, role: 'time_keeper', clubId: club.id });
  store.destroy(a.session.id);
  assert.equal(store.load(a.token), null);
  assert.equal(store.destroyForUser(user.id), 1);
  assert.equal(store.load(b.token), null);

  store.create({ userId: user.id, role: 'time_keeper', clubId: club.id });
  store.create({ userId: null, role: 'cone_counter', clubId: club.id, expiresAt: clock.now + 10 });
  clock.now += 10;
  assert.equal(store.purgeExpired(), 1);
});

test('deleting a user deletes their sessions', (t) => {
  const { store, user, club, db } = setup(t);
  const { token } = store.create({ userId: user.id, role: 'time_keeper', clubId: club.id });
  db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  assert.equal(store.load(token), null);
});
