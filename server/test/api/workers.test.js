// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword } from '../../src/auth/password.js';
import { runGroupsRepo } from '../../src/db/repos/runGroups.js';
import { DEFAULT_STATIONS } from '../../src/domain/workers/stations.js';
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

const PASSWORD = 'a long test password';
const HOUR = 60 * 60 * 1000;

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { shortName: 'home' });
  const other = aClub(db, { shortName: 'away' });
  const season = aSeason(db, club.id);
  someClasses(db, season.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { sessions: 2 });
  const second = anEvent(db, { clubId: club.id, seasonId: season.id });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of /** @type {const} */ ([
    ['admin', 'event_admin', club.id],
    ['boss', 'club_admin', club.id],
    ['reg', 'registrar', club.id],
    ['tech', 'tech_inspector', club.id],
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
  const audits = (/** @type {string} */ action) =>
    db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action)?.n;
  const groups = runGroupsRepo(db).list(event.id);
  return { url, db, club, other, event, second, groups, loginAs, audits };
}

test('event PINs: made by event admins, shown once, stored hashed', async (t) => {
  const { url, db, event, loginAs, audits } = await setup(t);
  const path = `/events/${event.id}/worker-pins`;
  const body = { roles: ['time_keeper', 'worker_checkin'], expiresAt: Date.now() + 4 * HOUR };

  assert.equal((await apiClient(url).post(path, body)).status, 401);
  assert.equal((await (await loginAs('reg')).post(path, body)).status, 403);
  assert.equal((await (await loginAs('away')).post(path, body)).status, 403);

  const admin = await loginAs('admin');
  const bad = await admin.post(path, { roles: ['club_admin'] });
  assert.equal(bad.status, 400, 'admin roles get no PIN');
  const past = await admin.post(path, { roles: ['time_keeper'] });
  assert.equal(past.status, 400, 'the test event’s day is over, so an expiry is needed');
  assert.ok(past.body.error.fields.expiresAt);
  const tooLong = await admin.post(path, {
    roles: ['time_keeper'],
    expiresAt: Date.now() + 8 * 24 * HOUR,
  });
  assert.equal(tooLong.status, 400);

  const made = await admin.post(path, body);
  assert.equal(made.status, 201);
  assert.equal(made.body.items.length, 2);
  for (const item of made.body.items) assert.match(item.pin, /^\d{6}$/);
  assert.equal(audits('event.worker_pins.create'), 1);
  const stored = db.prepare('SELECT pin_hash FROM event_worker_pins').all();
  assert.ok(stored.every((row) => String(row.pin_hash).startsWith('scrypt$')));

  const list = await admin.get(path);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.items.map((/** @type {any} */ p) => p.role).sort(), [
    'time_keeper',
    'worker_checkin',
  ]);
  assert.ok(list.body.items.every((/** @type {any} */ p) => !('pin' in p) && !('pinHash' in p)));
  assert.equal((await (await loginAs('reg')).get(path)).status, 403);

  // The login page sees which roles have a PIN, and nothing else.
  const roles = await apiClient(url).get(`/events/${event.id}/worker-roles`);
  assert.equal(roles.status, 200);
  assert.deepEqual(roles.body.items, [
    { role: 'time_keeper', roleName: 'Time Keeper' },
    { role: 'worker_checkin', roleName: 'Worker Check-in' },
  ]);
});

test('the default expiry is the end of the event’s day', async (t) => {
  const { db, club, loginAs } = await setup(t);
  const season = db.prepare('SELECT id FROM seasons WHERE club_id = ?').get(club.id);
  const tomorrow = new Date(Date.now() + 24 * HOUR);
  const date = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  const event = anEvent(db, { clubId: club.id, seasonId: Number(season?.id) }, { date });
  const admin = await loginAs('admin');
  const made = await admin.post(`/events/${event.id}/worker-pins`, { roles: ['starter'] });
  assert.equal(made.status, 400, 'unknown role');
  const ok = await admin.post(`/events/${event.id}/worker-pins`, { roles: ['car_queuer'] });
  assert.equal(ok.status, 201);
  const end = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate() + 1);
  assert.equal(ok.body.items[0].expiresAt, end.getTime());
});

test('PIN login: an event-scoped session that other events and admin routes refuse', async (t) => {
  const { url, db, event, second, loginAs, audits } = await setup(t);
  const admin = await loginAs('admin');
  const expiresAt = Date.now() + 4 * HOUR;
  const made = await admin.post(`/events/${event.id}/worker-pins`, {
    roles: ['tech_inspector'],
    expiresAt,
  });
  const { pin } = made.body.items[0];
  const entry = aParticipant(db, event.id);
  const otherEntry = aParticipant(db, second.id);

  const phone = apiClient(url);
  const wrong = await phone.post(`/events/${event.id}/worker-login`, {
    role: 'tech_inspector',
    pin: pin === '000000' ? '111111' : '000000',
  });
  assert.equal(wrong.status, 401);
  const noPin = await phone.post(`/events/${event.id}/worker-login`, { role: 'car_queuer', pin });
  assert.equal(noPin.status, 401, 'a role without a PIN');
  const malformed = await phone.post(`/events/${event.id}/worker-login`, {
    role: 'tech_inspector',
    pin: '12',
  });
  assert.equal(malformed.status, 400);

  const login = await phone.post(`/events/${event.id}/worker-login`, {
    role: 'tech_inspector',
    pin,
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.user, null);
  assert.equal(login.body.role, 'tech_inspector');
  assert.equal(login.body.eventId, event.id);
  assert.equal(audits('auth.worker_login'), 1);
  const row = db
    .prepare('SELECT expires_at, worker_pin_id FROM sessions WHERE event_id = ?')
    .get(event.id);
  assert.equal(row?.expires_at, expiresAt, 'the session ends with the PIN');
  assert.ok(row?.worker_pin_id);

  // Its own event: yes. Another event of the same club: no. Admin work: no.
  assert.equal((await phone.post(`/participants/${entry}/tech`, { value: true })).status, 200);
  assert.equal((await phone.post(`/participants/${otherEntry}/tech`, { value: true })).status, 403);
  assert.equal((await phone.get(`/events/${event.id}/worker-pins`)).status, 403);
  assert.equal(
    (await phone.post('/auth/password', { currentPassword: 'x', newPassword: 'y'.repeat(12) }))
      .status,
    403,
  );
  const me = await phone.get('/auth/me');
  assert.equal(me.body.role, 'tech_inspector');
});

test('a new PIN or a removed one logs out its sessions; expired PINs stop working', async (t) => {
  const { url, db, event, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const path = `/events/${event.id}/worker-pins`;
  const expiresAt = Date.now() + 4 * HOUR;
  const first = (await admin.post(path, { roles: ['car_queuer'], expiresAt })).body.items[0].pin;

  const phone = apiClient(url);
  const login = () =>
    phone.post(`/events/${event.id}/worker-login`, { role: 'car_queuer', pin: first });
  assert.equal((await login()).status, 200);
  assert.equal((await phone.get('/auth/me')).body.role, 'car_queuer');

  const again = (await admin.post(path, { roles: ['car_queuer'], expiresAt })).body.items[0].pin;
  assert.equal((await phone.get('/auth/me')).body.user, null);
  assert.equal((await phone.get('/auth/me')).body.role, undefined, 'logged out');
  if (again !== first) assert.equal((await login()).status, 401, 'the old PIN is gone');

  const fresh = apiClient(url);
  const ok = await fresh.post(`/events/${event.id}/worker-login`, {
    role: 'car_queuer',
    pin: again,
  });
  assert.equal(ok.status, 200);
  assert.equal((await admin.del(`${path}/car_queuer`)).status, 204);
  assert.equal((await fresh.get('/auth/me')).body.role, undefined, 'removing the PIN logs out');
  assert.equal((await admin.del(`${path}/car_queuer`)).status, 404);

  // Expired: the PIN no longer logs in, and the login page doesn't offer it.
  const third = (await admin.post(path, { roles: ['cone_counter'], expiresAt })).body.items[0].pin;
  db.prepare('UPDATE event_worker_pins SET expires_at = ?').run(Date.now() - 1);
  const late = await apiClient(url).post(`/events/${event.id}/worker-login`, {
    role: 'cone_counter',
    pin: third,
  });
  assert.equal(late.status, 401);
  assert.deepEqual((await apiClient(url).get(`/events/${event.id}/worker-roles`)).body.items, []);
});

test('PIN logins end 12 hours after sign-in (Time Keeper 24), even with a week-long PIN', async (t) => {
  const { url, db, event, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const made = await admin.post(`/events/${event.id}/worker-pins`, {
    roles: ['cone_counter', 'time_keeper'],
    expiresAt: Date.now() + 7 * 24 * HOUR - 60_000,
  });
  const pinOf = (/** @type {string} */ role) =>
    made.body.items.find((/** @type {any} */ i) => i.role === role).pin;
  const cones = apiClient(url);
  const tk = apiClient(url);
  const before = Date.now();
  const conesLogin = await cones.post(`/events/${event.id}/worker-login`, {
    role: 'cone_counter',
    pin: pinOf('cone_counter'),
  });
  const tkLogin = await tk.post(`/events/${event.id}/worker-login`, {
    role: 'time_keeper',
    pin: pinOf('time_keeper'),
  });
  assert.equal(conesLogin.status, 200);
  assert.equal(tkLogin.status, 200);
  // The cookie and the screen's warning both know when it ends.
  const maxAge = Number(/Max-Age=(\d+)/.exec(conesLogin.headers.get('set-cookie') ?? '')?.[1]);
  assert.ok(maxAge <= 12 * 3600 && maxAge > 12 * 3600 - 60, `cookie Max-Age ${maxAge}`);
  assert.ok(conesLogin.body.sessionEndsInMs <= 12 * HOUR);
  assert.ok(conesLogin.body.sessionEndsInMs > 12 * HOUR - 60_000);
  const tkMe = await tk.get('/auth/me');
  assert.ok(tkMe.body.sessionEndsInMs > 24 * HOUR - 60_000 - (Date.now() - before));
  assert.equal(conesLogin.body.sessionEndsWithPin, false);
  assert.equal((await admin.get('/auth/me')).body.sessionEndsInMs, undefined, 'users slide');

  // 12 hours and a minute later (moving sign-in back stands in for waiting).
  const shift = (/** @type {number} */ ms) =>
    db
      .prepare('UPDATE sessions SET created_at = created_at - ? WHERE event_id = ?')
      .run(ms, event.id);
  shift(12 * HOUR + 60_000);
  assert.equal((await cones.get('/auth/me')).body.role, undefined, 'the Cone Counter is out');
  assert.equal(
    (
      await cones.post(`/events/${event.id}/worker-login`, {
        role: 'cone_counter',
        pin: pinOf('cone_counter'),
      })
    ).status,
    200,
    'signing in again with the PIN starts a fresh 12 hours',
  );
  assert.equal((await cones.get('/auth/me')).body.role, 'cone_counter');
  const tkLater = await tk.get('/auth/me');
  assert.equal(tkLater.body.role, 'time_keeper', 'the Time Keeper is still in');
  assert.ok(tkLater.body.sessionEndsInMs <= 12 * HOUR);
  shift(12 * HOUR);
  assert.equal((await tk.get('/auth/me')).body.role, undefined, 'and out after 24 hours');
});

test('PIN login is throttled', async (t) => {
  const { url, event, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const { pin } = (
    await admin.post(`/events/${event.id}/worker-pins`, {
      roles: ['registrar'],
      expiresAt: Date.now() + HOUR,
    })
  ).body.items[0];
  const phone = apiClient(url);
  const wrongPin = pin === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    const res = await phone.post(`/events/${event.id}/worker-login`, {
      role: 'registrar',
      pin: wrongPin,
    });
    assert.equal(res.status, 401);
  }
  const locked = await phone.post(`/events/${event.id}/worker-login`, { role: 'registrar', pin });
  assert.equal(locked.status, 429, 'even the right PIN waits');
});

test('club worker stations: the standard list until the club sets its own', async (t) => {
  const { url, club, event, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const body = { workerStations: [' Starter ', 'Course #1', 'starter', '', 'Snack  bar'] };
  assert.equal((await admin.patch(`/clubs/${club.id}`, body)).status, 403, 'needs club.manage');
  assert.equal((await (await loginAs('away')).patch(`/clubs/${club.id}`, body)).status, 403);
  assert.equal((await apiClient(url).patch(`/clubs/${club.id}`, body)).status, 401);

  const boss = await loginAs('boss');
  const before = await boss.get(`/clubs/${club.id}`);
  assert.deepEqual(before.body.club.workerStations, [...DEFAULT_STATIONS]);
  const tooMany = await boss.patch(`/clubs/${club.id}`, {
    workerStations: Array.from({ length: 61 }, (_, i) => `S${i}`),
  });
  assert.equal(tooMany.status, 400);
  assert.equal((await boss.patch(`/clubs/${club.id}`, { workerStations: 'Starter' })).status, 400);

  const saved = await boss.patch(`/clubs/${club.id}`, body);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.club.workerStations, ['Starter', 'Course #1', 'Snack bar']);
  const list = await boss.get(`/events/${event.id}/worker-checkins`);
  assert.deepEqual(list.body.stations, ['Starter', 'Course #1', 'Snack bar']);
  // Other settings stay; an empty list goes back to the standard one.
  const renamed = await boss.patch(`/clubs/${club.id}`, { name: 'Home Club' });
  assert.deepEqual(renamed.body.club.workerStations, ['Starter', 'Course #1', 'Snack bar']);
  const reset = await boss.patch(`/clubs/${club.id}`, { workerStations: [] });
  assert.deepEqual(reset.body.club.workerStations, [...DEFAULT_STATIONS]);
});

test('worker check-ins: stations, one per driver per session, live and audited', async (t) => {
  const { url, db, event, groups, loginAs, audits } = await setup(t);
  const ada = aParticipant(db, event.id, { firstName: 'Ada', lastName: 'Worker' });
  const path = `/events/${event.id}/worker-checkins`;
  const red = groups[0].id;

  const reg = await loginAs('reg');
  const list = await reg.get(path);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.stations, [...DEFAULT_STATIONS]);
  assert.deepEqual(list.body.items, []);
  assert.equal((await (await loginAs('tech')).get(path)).status, 403);

  const body = { participantId: ada, station: 'starter', session: 1, runGroupId: red };
  assert.equal((await apiClient(url).post(path, body)).status, 401);
  assert.equal((await (await loginAs('tech')).post(path, body)).status, 403);

  const created = await reg.post(path, body);
  assert.equal(created.status, 201);
  assert.equal(created.body.checkin.station, 'Starter', 'the club’s spelling');
  assert.equal(created.body.checkin.name, 'Ada Worker');
  assert.equal(created.body.checkin.checkedIn, true);
  assert.equal(typeof created.body.seq, 'number');
  assert.equal(audits('worker_checkin.create'), 1);

  const twice = await reg.post(path, { ...body, station: 'Course #3' });
  assert.equal(twice.status, 409);
  assert.match(twice.body.error.message, /already on Starter in session 1/);
  assert.equal((await reg.post(path, { ...body, session: 2, checkedIn: false })).status, 201);

  for (const [change, field] of /** @type {const} */ ([
    [{ station: 'Snack bar' }, 'station'],
    [{ session: 3 }, 'session'],
    [{ runGroupId: 99999 }, 'runGroupId'],
    [{ participantId: 99999 }, 'participantId'],
  ])) {
    const res = await reg.post(path, { ...body, ...change });
    assert.equal(res.status, 400, field);
    assert.ok(res.body.error.fields[field], field);
  }
  assert.equal((await reg.post(path, { station: 'Starter' })).status, 400);

  const id = created.body.checkin.id;
  const unchecked = await reg.patch(`/worker-checkins/${id}`, { checkedIn: false });
  assert.equal(unchecked.status, 200);
  assert.equal(unchecked.body.checkin.checkedIn, false);
  assert.equal((await reg.patch(`/worker-checkins/${id}`, { checkedIn: 'yes' })).status, 400);
  assert.equal(
    (await (await loginAs('tech')).patch(`/worker-checkins/${id}`, { checkedIn: true })).status,
    403,
  );
  assert.equal((await (await loginAs('away')).del(`/worker-checkins/${id}`)).status, 403);
  const removed = await reg.del(`/worker-checkins/${id}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.id, id);
  assert.equal((await reg.del(`/worker-checkins/${id}`)).status, 404);
});

test('deleting an event ends its PIN logins, even if a new event gets the same id', async (t) => {
  const { url, db, club, event, second, loginAs } = await setup(t);
  // The highest id is the one SQLite may hand out again.
  const target = event.id > second.id ? event : second;
  const boss = await loginAs('boss');
  const { pin } = (
    await boss.post(`/events/${target.id}/worker-pins`, {
      roles: ['registrar'],
      expiresAt: Date.now() + HOUR,
    })
  ).body.items[0];
  const phone = apiClient(url);
  assert.equal(
    (await phone.post(`/events/${target.id}/worker-login`, { role: 'registrar', pin })).status,
    200,
  );
  const deleted = await boss.del(`/events/${target.id}?confirm=${encodeURIComponent(target.name)}`);
  assert.equal(deleted.status, 204);
  const season = db.prepare('SELECT id FROM seasons WHERE club_id = ?').get(club.id);
  const reborn = anEvent(db, { clubId: club.id, seasonId: Number(season?.id) });
  assert.equal(reborn.id, target.id, 'the id was reused');
  assert.equal((await phone.get('/auth/me')).body.role, undefined);
  const write = await phone.post(`/events/${reborn.id}/participants`, {
    firstName: 'Eve',
    lastName: 'Late',
    carNumber: '9',
    className: 'SS',
  });
  assert.equal(write.status, 401);
});

test('a PIN login stops working when its PIN row is gone, even without a session cleanup', async (t) => {
  const { url, db, event, loginAs } = await setup(t);
  const admin = await loginAs('admin');
  const { pin } = (
    await admin.post(`/events/${event.id}/worker-pins`, {
      roles: ['car_queuer'],
      expiresAt: Date.now() + HOUR,
    })
  ).body.items[0];
  const phone = apiClient(url);
  await phone.post(`/events/${event.id}/worker-login`, { role: 'car_queuer', pin });
  assert.equal((await phone.get('/auth/me')).body.role, 'car_queuer');
  db.prepare('DELETE FROM event_worker_pins').run();
  assert.equal((await phone.get('/auth/me')).body.role, undefined);
});

test('registrar PIN logins search members through the event, without contact details', async (t) => {
  const { url, db, club, event, second, loginAs } = await setup(t);
  db.prepare(
    `INSERT INTO members (club_id, first_name, last_name, dedicated_number, email, contact_json,
       created_at, updated_at) VALUES (?, 'Mia', 'Finder', '41', 'mia@example.test', ?, 0, 0)`,
  ).run(club.id, JSON.stringify({ phone: '555-0100' }));
  const admin = await loginAs('admin');
  const { pin } = (
    await admin.post(`/events/${event.id}/worker-pins`, {
      roles: ['registrar', 'tech_inspector'],
      expiresAt: Date.now() + HOUR,
    })
  ).body.items.find((/** @type {any} */ p) => p.role === 'registrar');
  const desk = apiClient(url);
  await desk.post(`/events/${event.id}/worker-login`, { role: 'registrar', pin });

  assert.equal((await desk.get(`/clubs/${club.id}/members?q=Mia`)).status, 403, 'club route');
  const found = await desk.get(`/events/${event.id}/member-search?q=Mia`);
  assert.equal(found.status, 200);
  assert.equal(found.body.items.length, 1);
  assert.equal(found.body.items[0].dedicatedNumber, '41');
  assert.ok(!('email' in found.body.items[0]) && !('contact' in found.body.items[0]));
  assert.equal((await desk.get(`/events/${second.id}/member-search?q=Mia`)).status, 403);
  assert.equal((await desk.get(`/events/${event.id}/member-search?limit=999`)).status, 400);
  assert.equal((await apiClient(url).get(`/events/${event.id}/member-search?q=M`)).status, 401);
  assert.equal(
    (await (await loginAs('tech')).get(`/events/${event.id}/member-search`)).status,
    403,
  );
});
