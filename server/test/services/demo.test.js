// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { verifyPassword } from '../../src/auth/password.js';
import { clubsRepo } from '../../src/db/repos/clubs.js';
import { eventsRepo } from '../../src/db/repos/events.js';
import { membersRepo } from '../../src/db/repos/members.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runsRepo } from '../../src/db/repos/runs.js';
import { sessionsRepo } from '../../src/db/repos/sessions.js';
import { settingsRepo } from '../../src/db/repos/settings.js';
import { usersRepo } from '../../src/db/repos/users.js';
import { workerCheckinsRepo } from '../../src/db/repos/workerCheckins.js';
import { workerPinsRepo } from '../../src/db/repos/workerPins.js';
import { createHub } from '../../src/realtime/hub.js';
import {
  createDemoService,
  DEMO_LOGINS,
  DEMO_PASSWORD,
  DEMO_PINS,
  DEMO_QUEUE_LENGTH,
  DEMO_SETTINGS_KEY,
  localDate,
} from '../../src/services/demo.js';
import { createPointsService } from '../../src/services/points.js';
import { createTimingService } from '../../src/services/timing.js';
import {
  aClub,
  aMember,
  anEvent,
  aParticipant,
  aSeason,
  aUser,
  TEST_HASH_PARAMS,
} from '../builders.js';
import { testDb } from '../helpers/db.js';
import { tempDir } from '../helpers/tmp.js';

const TODAY = '2026-06-13';
const NOW = Date.UTC(2026, 5, 13, 15);

/** @param {import('node:test').TestContext} t @param {{ owner?: boolean }} [options] */
function setup(t, { owner = true } = {}) {
  const db = testDb(t, { clock: () => NOW });
  if (owner) aUser(db, { clubId: null, username: 'owner', role: 'owner' });
  const timing = createTimingService({ db, hub: createHub(), clock: () => NOW });
  const demo = createDemoService({
    db,
    timing,
    clock: () => NOW,
    hashParams: TEST_HASH_PARAMS,
    members: 40,
    pause: async () => {},
  });
  return { db, timing, demo };
}

test('the demo needs the setup wizard first', async (t) => {
  const { demo, db } = setup(t, { owner: false });
  const done = await demo.add({ today: TODAY });
  assert.equal(done.ok, false);
  assert.match(done.message, /setup wizard/);
  assert.equal(clubsRepo(db).count(), 0);
});

test('adds a whole demo club: logins, members, a season of results and today’s event', async (t) => {
  const { demo, db } = setup(t);
  const done = await demo.add({ today: TODAY });
  assert.equal(done.ok, true);
  assert.equal(done.added, true);
  const status = demo.status();
  assert.ok(status);
  assert.equal(status.shortName, 'demo');
  const club = /** @type {import('../../src/db/repos/clubs.js').Club} */ (
    clubsRepo(db).getById(status.clubId)
  );
  assert.equal(club.settings.demo, true);

  // A login per role, all with the demo password.
  const users = usersRepo(db).listForClub(club.id);
  assert.deepEqual(users.map((u) => u.role).sort(), DEMO_LOGINS.map((l) => l.role).sort());
  const hash = /** @type {string} */ (usersRepo(db).getPasswordHash(users[0].id));
  assert.equal(await verifyPassword(DEMO_PASSWORD, hash), true);

  assert.equal(membersRepo(db).listAll(club.id).length, 40);

  // Seven finished events every two weeks, then today's.
  const events = eventsRepo(db)
    .listByClub(club.id)
    .sort((a, b) => a.date.localeCompare(b.date));
  assert.equal(events.length, 8);
  assert.equal(events[7].date, TODAY);
  assert.equal(events[0].date, '2026-03-07');
  const runs = runsRepo(db);
  for (const event of events.slice(0, 7)) {
    const entries = participantsRepo(db).listByEvent(event.id);
    const eventRuns = runs.listByEvent(event.id);
    assert.ok(entries.length > 10);
    assert.equal(eventRuns.length, entries.length * 4, event.name);
    assert.ok(eventRuns.every((r) => r.status === 'F'));
    assert.ok(entries.every((p) => p.memberId !== null && p.checkedIn && p.teched));
    const results = [...participantsRepo(db).resultsByEvent(event.id).values()];
    assert.ok(results.some((r) => r.rankOverall === 1));
  }

  // Today: live (nothing else was), first heat on course with cars queued, workers out, PINs.
  const today = events[7];
  assert.equal(status.todayEventId, today.id);
  assert.equal(today.isLive, true);
  assert.equal(today.currentSession, 1);
  const todayRuns = runs.listByEvent(today.id);
  assert.equal(todayRuns.filter((r) => r.status === 'Q').length, DEMO_QUEUE_LENGTH);
  assert.ok(todayRuns.some((r) => r.status === 'F'));
  const groups = new Set(
    todayRuns.map((r) => participantsRepo(db).getById(r.participantId)?.runGroupId),
  );
  assert.deepEqual([...groups], [today.currentRunGroupId]);
  assert.ok(workerCheckinsRepo(db).listByEvent(today.id).length > 5);
  const pins = workerPinsRepo(db).list(today.id);
  assert.deepEqual(pins.map((p) => p.role).sort(), Object.keys(DEMO_PINS).sort());
  const pin =
    /** @type {NonNullable<ReturnType<ReturnType<typeof workerPinsRepo>['getForLogin']>>} */ (
      workerPinsRepo(db).getForLogin(today.id, 'time_keeper')
    );
  assert.equal(await verifyPassword(DEMO_PINS.time_keeper, pin.pinHash), true);
  assert.ok(pin.expiresAt > NOW + 24 * 60 * 60 * 1000);

  // Standings: drops, and a ladies and a rookie board.
  const season = /** @type {import('../../src/services/points.js').Standings} */ (
    createPointsService({ db }).standings(today.seasonId)
  );
  assert.ok(season.pax.length > 20);
  assert.ok(season.class.length > 20);
  assert.ok(season.pax.some((e) => e.droppedEventIds.length > 0));
  assert.ok(season.ladies.length > 0);
  assert.ok(season.rookie.length > 0);
  assert.ok(
    membersRepo(db)
      .listAll(club.id)
      .some((m) => m.totalEvents >= 7),
  );
});

test('adds the demo once, and the same seed gives the same club', async (t) => {
  const a = setup(t);
  const b = setup(t);
  await a.demo.add({ today: TODAY });
  await b.demo.add({ today: TODAY });
  const again = await a.demo.add({ today: TODAY });
  assert.equal(again.ok, true);
  assert.equal(again.added, false);
  assert.match(again.message, /already a demo club/);
  assert.equal(clubsRepo(a.db).count(), 1);
  /** @param {import('../../src/db/sqlite.js').Db} db */
  const results = (db) =>
    db
      .prepare(
        `SELECT first_name, last_name, class_name, best_ms, rank_pax, class_points_e3
         FROM participants ORDER BY id`,
      )
      .all();
  assert.deepEqual(results(a.db), results(b.db));
});

test('leaves a real club named "demo" alone and does not add', async (t) => {
  const { demo, db } = setup(t);
  aClub(db, { shortName: 'demo', name: 'Our Real Club' });
  const done = await demo.add({ today: TODAY });
  assert.equal(done.ok, false);
  assert.match(done.message, /already uses the short name/);
  assert.equal(demo.status(), null);
  assert.equal(demo.remove().removed, false);
  assert.equal(clubsRepo(db).getByShortName('demo')?.name, 'Our Real Club');
});

test('does not take over another club’s live event', async (t) => {
  const { demo, db } = setup(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  const real = anEvent(db, { clubId: club.id, seasonId: season.id });
  eventsRepo(db).setLive(real.id);
  await demo.add({ today: TODAY });
  assert.equal(eventsRepo(db).getLive()?.id, real.id);
});

test('removing the demo deletes only the demo club', async (t) => {
  const { demo, db, timing } = setup(t);
  // A real club with a member, an event, an entry, a run and a logged-in user.
  const club = aClub(db, { shortName: 'real' });
  const season = aSeason(db, club.id);
  const member = aMember(db, club.id);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id });
  const entry = aParticipant(db, event.id, { memberId: member.id });
  assert.equal(
    timing.apply(event.id, 'queueAdd', { participantId: entry, session: 1 }, { actor: 'x' }).ok,
    true,
  );
  const admin = aUser(db, { clubId: club.id, username: 'admin' });
  sessionsRepo(db).insert({
    id: 'real-session',
    userId: admin.id,
    workerPinId: null,
    clubId: club.id,
    eventId: null,
    role: 'club_admin',
    expiresAt: NOW + 1000,
    userAgent: null,
  });
  const before = counts(db, club.id);

  await demo.add({ today: TODAY });
  const demoClubId = /** @type {number} */ (demo.status()?.clubId);
  sessionsRepo(db).insert({
    id: 'demo-worker',
    userId: null,
    workerPinId: workerPinsRepo(db).list(/** @type {number} */ (demo.status()?.todayEventId))[0].id,
    clubId: demoClubId,
    eventId: demo.status()?.todayEventId ?? null,
    role: 'registrar',
    expiresAt: NOW + 1000,
    userAgent: null,
  });

  assert.equal(demo.remove().removed, true);
  assert.equal(demo.status(), null);
  assert.equal(settingsRepo(db).get(DEMO_SETTINGS_KEY), undefined);
  assert.equal(clubsRepo(db).getById(demoClubId), null);
  assert.equal(sessionsRepo(db).get('demo-worker'), null);
  assert.ok(sessionsRepo(db).get('real-session'));
  assert.deepEqual(counts(db, club.id), before);
  // Nothing of the demo is left anywhere.
  for (const table of ['members', 'events', 'users', 'seasons']) {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE club_id = ?`).get(demoClubId);
    assert.equal(Number(row?.n), 0, table);
  }
  assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM participants').get()?.n), 1);
  assert.equal(demo.remove().removed, false);
  // And it can come back.
  assert.equal((await demo.add({ today: TODAY })).added, true);
});

test('removing the demo deletes its course maps and keeps other clubs’ maps', async (t) => {
  const { db, timing } = setup(t);
  const uploads = tempDir(t);
  const demo = createDemoService({
    db,
    timing,
    hashParams: TEST_HASH_PARAMS,
    uploadsDir: uploads,
    members: 10,
    pause: async () => {},
  });
  const club = aClub(db);
  const real = anEvent(db, { clubId: club.id, seasonId: aSeason(db, club.id).id });
  await demo.add({ today: TODAY });
  const demoEvent = /** @type {number} */ (demo.status()?.todayEventId);
  for (const id of [real.id, demoEvent]) {
    mkdirSync(path.join(uploads, 'events', String(id)), { recursive: true });
    writeFileSync(path.join(uploads, 'events', String(id), 'map.png'), 'x');
    eventsRepo(db).setCourseMapPath(id, `events/${id}/map.png`);
  }
  demo.remove();
  assert.equal(existsSync(path.join(uploads, 'events', String(demoEvent))), false);
  assert.equal(existsSync(path.join(uploads, 'events', String(real.id), 'map.png')), true);
});

test('a failed add takes away the half-made demo club', async (t) => {
  const { db, timing } = setup(t);
  const demo = createDemoService({
    db,
    timing: {
      ...timing,
      apply: () => ({ ok: false, code: 'conflict', message: 'boom' }),
    },
    hashParams: TEST_HASH_PARAMS,
    members: 10,
    pause: async () => {},
  });
  await assert.rejects(demo.add({ today: TODAY }), /boom/);
  assert.equal(demo.status(), null);
  assert.equal(clubsRepo(db).count(), 0);
});

test('localDate is the date in this computer’s time zone', () => {
  assert.equal(localDate(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
});

/** @param {import('../../src/db/sqlite.js').Db} db @param {number} clubId */
function counts(db, clubId) {
  return {
    members: Number(
      db.prepare('SELECT COUNT(*) AS n FROM members WHERE club_id = ?').get(clubId)?.n,
    ),
    events: Number(db.prepare('SELECT COUNT(*) AS n FROM events WHERE club_id = ?').get(clubId)?.n),
    runs: Number(db.prepare('SELECT COUNT(*) AS n FROM runs').get()?.n),
    users: Number(db.prepare('SELECT COUNT(*) AS n FROM users WHERE club_id = ?').get(clubId)?.n),
  };
}

test('adds the demo without a disk flush per commit, then goes back to full flushes', async (t) => {
  const db = testDb(t, { clock: () => NOW });
  aUser(db, { clubId: null, username: 'owner', role: 'owner' });
  const synchronous = () => db.prepare('PRAGMA synchronous').get()?.synchronous;
  /** @type {unknown[]} */
  const seen = [];
  const demo = createDemoService({
    db,
    timing: createTimingService({ db, hub: createHub(), clock: () => NOW }),
    clock: () => NOW,
    hashParams: TEST_HASH_PARAMS,
    members: 40,
    pause: async () => {
      seen.push(synchronous());
    },
  });
  const done = await demo.add({ today: TODAY });
  assert.equal(done.ok, true);
  assert.ok(seen.length > 0);
  assert.ok(seen.every((value) => value === 1)); // NORMAL while it adds
  assert.equal(synchronous(), 2); // FULL again after
});
