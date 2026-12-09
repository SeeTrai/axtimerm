// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  sessionStore,
  TOUCH_INTERVAL_MS,
  tokenToId,
  USER_SESSION_TTL_MS,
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
