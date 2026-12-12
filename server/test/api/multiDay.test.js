// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextDate } from '../../src/api/multiDay.js';
import { hashPassword } from '../../src/auth/password.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { runGroupsRepo } from '../../src/db/repos/runGroups.js';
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

/** @param {import('node:test').TestContext} t */
async function setup(t) {
  const { url, running } = await startTestServer(t);
  const { db } = running;
  const club = aClub(db, { name: 'Home Solo', shortName: 'home' });
  const other = aClub(db, { name: 'Away Solo', shortName: 'away' });
  const season = aSeason(db, club.id, { year: 2026 });
  const season2 = aSeason(db, club.id, { year: 2027 });
  const otherSeason = aSeason(db, other.id, { year: 2026 });
  const passwordHash = await hashPassword(PASSWORD, TEST_HASH_PARAMS);
  for (const [username, role, clubId] of [
    ['admin', 'club_admin', club.id],
    ['reg', 'registrar', club.id],
    ['away', 'club_admin', other.id],
  ]) {
    aUser(db, {
      clubId: /** @type {number} */ (clubId),
      username: String(username),
      role: String(role),
      passwordHash,
    });
  }
  /** @param {string} username */
  const loginAs = async (username) => {
    const api = apiClient(url);
    assert.equal((await api.post('/auth/login', { username, password: PASSWORD })).status, 200);
    return api;
  };
  /** @param {string} date @param {Record<string, unknown>} [overrides] */
  const day = (date, overrides = {}) =>
    anEvent(db, { clubId: club.id, seasonId: season.id }, { date, ...overrides });
  const audits = (/** @type {string} */ action) =>
    db.prepare('SELECT COUNT(*) AS n FROM audit_log WHERE action = ?').get(action)?.n;
  const prevOf = (/** @type {number} */ id) =>
    participantsRepo(db).getById(id)?.previousDayParticipantId ?? null;
  return { url, db, club, other, season, season2, otherSeason, loginAs, day, audits, prevOf };
}

test('nextDate moves one calendar day, across months and years', () => {
  assert.equal(nextDate('2026-05-02'), '2026-05-03');
  assert.equal(nextDate('2026-05-31'), '2026-06-01');
  assert.equal(nextDate('2026-12-31'), '2027-01-01');
  assert.equal(nextDate('2028-02-28'), '2028-02-29');
});

test('add next day: copies the setup, starts the multi-day event, permissions', async (t) => {
  const { url, db, loginAs, day, audits } = await setup(t);
  const sat = day('2026-05-02', {
    name: 'Spring Doubleheader',
    locationName: 'Airfield',
    conePenaltyMs: 1000,
    maxRunsPerDriver: 6,
    numberOfSplits: 2,
  });
  const groups = runGroupsRepo(db).list(sat.id);
  runGroupsRepo(db).replaceClassGroups(sat.id, [{ className: 'SS', runGroupId: groups[1].id }]);
  const path = `/events/${sat.id}/next-day`;

  assert.equal((await apiClient(url).post(path, {})).status, 401);
  assert.equal((await (await loginAs('reg')).post(path, {})).status, 403);
  assert.equal((await (await loginAs('away')).post(path, {})).status, 403);
  const admin = await loginAs('admin');
  assert.equal((await admin.post(path, { date: 'tomorrow' })).status, 400);
  assert.equal((await admin.post(path, { name: '' })).status, 400);
  const before = await admin.post(path, { date: '2026-05-02' });
  assert.equal(before.status, 400);
  assert.ok(before.body.error.fields.date);

  const res = await admin.post(path, {});
  assert.equal(res.status, 201);
  const sun = res.body.event;
  assert.equal(sun.date, '2026-05-03');
  assert.equal(sun.name, 'Spring Doubleheader Day 2');
  assert.deepEqual(
    [sun.locationName, sun.conePenaltyMs, sun.maxRunsPerDriver, sun.numberOfSplits],
    ['Airfield', 1000, 6, 2],
  );
  assert.deepEqual(
    sun.runGroups.map((/** @type {any} */ g) => [g.name, g.color]),
    groups.map((g) => [g.name, g.color]),
  );
  const sunGroups = runGroupsRepo(db).list(sun.id);
  assert.deepEqual(runGroupsRepo(db).listClassGroups(sun.id), [
    { className: 'SS', runGroupId: sunGroups[1].id },
  ]);
  assert.equal(sun.multiDayId, res.body.multiDay.id);
  assert.equal(sun.dayNumber, 2);
  assert.equal(res.body.multiDay.name, 'Spring Doubleheader');
  assert.deepEqual(
    res.body.multiDay.days.map((/** @type {any} */ d) => [d.eventId, d.dayNumber]),
    [
      [sat.id, 1],
      [sun.id, 2],
    ],
  );
  assert.equal(res.body.multiDay.pointsFrom, 'combined');
  assert.equal(res.body.multiDay.missingDay, 'unranked');
  assert.equal(audits('event.next_day'), 1);

  // The event read shows the days, to anyone.
  const read = await apiClient(url).get(`/events/${sat.id}`);
  assert.equal(read.body.event.dayNumber, 1);
  assert.equal(read.body.multiDay.days.length, 2);
  assert.equal((await apiClient(url).get(`/events/${day('2026-06-01').id}`)).body.multiDay, null);

  // Only from the last day; a third day goes on the end.
  assert.equal((await admin.post(path, {})).status, 409);
  const mon = await admin.post(`/events/${sun.id}/next-day`, { name: 'Monday' });
  assert.equal(mon.status, 201);
  assert.equal(mon.body.event.name, 'Monday');
  assert.equal(mon.body.event.dayNumber, 3);
});

test('link to an earlier event: same club, season and order; permissions', async (t) => {
  const { url, db, club, season2, loginAs, day, audits, other, otherSeason } = await setup(t);
  const sat = day('2026-05-02', { name: 'Round 4' });
  const sun = day('2026-05-03', { name: 'Round 5' });
  const path = `/events/${sun.id}/multi-day`;
  const body = { previousEventId: sat.id, multiDayName: 'June Weekend' };
  assert.equal((await apiClient(url).post(path, body)).status, 401);
  assert.equal((await (await loginAs('reg')).post(path, body)).status, 403);
  const admin = await loginAs('admin');
  assert.equal((await admin.post(path, {})).status, 400);
  assert.equal((await admin.post(path, { previousEventId: 'x' })).status, 400);
  assert.equal((await admin.post(path, { previousEventId: sun.id })).status, 400);
  const later = day('2026-05-09');
  assert.equal((await admin.post(path, { previousEventId: later.id })).status, 400);
  const sameDay = day('2026-05-03');
  assert.equal((await admin.post(path, { previousEventId: sameDay.id })).status, 400);
  const otherYear = anEventIn(db, club.id, season2.id, '2026-05-01');
  assert.equal((await admin.post(path, { previousEventId: otherYear.id })).status, 400);
  const away = anEventIn(db, other.id, otherSeason.id, '2026-05-01');
  assert.equal((await admin.post(path, { previousEventId: away.id })).status, 400);

  const res = await admin.post(path, body);
  assert.equal(res.status, 200);
  assert.equal(res.body.multiDay.name, 'June Weekend');
  assert.deepEqual(
    res.body.multiDay.days.map((/** @type {any} */ d) => d.eventId),
    [sat.id, sun.id],
  );
  assert.equal(audits('event.multi_day.link'), 1);
  // Already a day; and only after the last day.
  assert.equal((await admin.post(path, body)).status, 409);
  const mon = day('2026-05-04');
  const notLast = await admin.post(`/events/${mon.id}/multi-day`, { previousEventId: sat.id });
  assert.equal(notLast.status, 400);
  assert.equal(
    (await admin.post(`/events/${mon.id}/multi-day`, { previousEventId: sun.id })).body.multiDay
      .days.length,
    3,
  );
});

/**
 * @param {import('../../src/db/sqlite.js').Db} db
 * @param {number} clubId
 * @param {number} seasonId
 * @param {string} date
 */
function anEventIn(db, clubId, seasonId, date) {
  return anEvent(db, { clubId, seasonId }, { date });
}

test('settings: name, points and the missing day rule', async (t) => {
  const { url, loginAs, day, audits } = await setup(t);
  const sat = day('2026-05-02');
  const loose = day('2026-05-09');
  const admin = await loginAs('admin');
  await admin.post(`/events/${sat.id}/next-day`, {});
  const path = `/events/${sat.id}/multi-day`;
  assert.equal((await apiClient(url).patch(path, { name: 'X' })).status, 401);
  assert.equal((await (await loginAs('reg')).patch(path, { name: 'X' })).status, 403);
  assert.equal((await admin.patch(path, {})).status, 400);
  assert.equal((await admin.patch(path, { pointsFrom: 'both' })).status, 400);
  assert.equal((await admin.patch(path, { missingDay: 'zero' })).status, 400);
  assert.equal((await admin.patch(`/events/${loose.id}/multi-day`, { name: 'X' })).status, 404);
  const res = await admin.patch(path, {
    name: 'Spring Weekend',
    pointsFrom: 'each_day',
    missingDay: 'after',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(
    [res.body.multiDay.name, res.body.multiDay.pointsFrom, res.body.multiDay.missingDay],
    ['Spring Weekend', 'each_day', 'after'],
  );
  assert.equal(audits('event.multi_day.update'), 1);
});

test('days keep their season and date order', async (t) => {
  const { loginAs, day, season2 } = await setup(t);
  const sat = day('2026-05-02');
  const admin = await loginAs('admin');
  const sun = (await admin.post(`/events/${sat.id}/next-day`, {})).body.event;
  assert.equal((await admin.patch(`/events/${sun.id}`, { date: '2026-05-02' })).status, 400);
  assert.equal((await admin.patch(`/events/${sat.id}`, { date: '2026-05-04' })).status, 400);
  assert.equal((await admin.patch(`/events/${sun.id}`, { date: '2026-05-10' })).status, 200);
  assert.equal((await admin.patch(`/events/${sat.id}`, { date: '2026-05-01' })).status, 200);
  assert.equal((await admin.patch(`/events/${sun.id}`, { seasonId: season2.id })).status, 400);
});

test('unlinking the middle day bridges the entry links and renumbers', async (t) => {
  const { url, db, loginAs, day, audits, prevOf } = await setup(t);
  const d1 = day('2026-05-02');
  const admin = await loginAs('admin');
  const d2 = (await admin.post(`/events/${d1.id}/next-day`, {})).body.event;
  const d3 = (await admin.post(`/events/${d2.id}/next-day`, {})).body.event;
  const repo = participantsRepo(db);
  // Ann ran all three days; Bob only days 2 and 3; Cy days 1 and 2.
  const ann1 = aParticipant(db, d1.id, { firstName: 'Ann' });
  const cy1 = aParticipant(db, d1.id, { firstName: 'Cy' });
  const ann2 = aParticipant(db, d2.id, { firstName: 'Ann' });
  const bob2 = aParticipant(db, d2.id, { firstName: 'Bob' });
  const cy2 = aParticipant(db, d2.id, { firstName: 'Cy' });
  const ann3 = aParticipant(db, d3.id, { firstName: 'Ann' });
  const bob3 = aParticipant(db, d3.id, { firstName: 'Bob' });
  repo.setPreviousDay(ann2, ann1);
  repo.setPreviousDay(cy2, cy1);
  repo.setPreviousDay(ann3, ann2);
  repo.setPreviousDay(bob3, bob2);

  const path = `/events/${d2.id}/multi-day`;
  assert.equal((await apiClient(url).del(path)).status, 401);
  assert.equal((await (await loginAs('reg')).del(path)).status, 403);
  const res = await admin.del(path);
  assert.equal(res.status, 200);
  assert.equal(res.body.linksChanged, 4);
  assert.deepEqual(
    res.body.multiDay.days.map((/** @type {any} */ d) => [d.eventId, d.dayNumber]),
    [
      [d1.id, 1],
      [d3.id, 2],
    ],
  );
  assert.equal(prevOf(ann3), ann1);
  assert.equal(prevOf(bob3), null);
  assert.equal(prevOf(ann2), null);
  assert.equal(prevOf(cy2), null);
  assert.equal(audits('event.multi_day.unlink'), 1);
  const read = await apiClient(url).get(`/events/${d2.id}`);
  assert.equal(read.body.multiDay, null);
  assert.equal(read.body.event.dayNumber, 0);
  // Not a day any more.
  assert.equal((await admin.del(path)).status, 404);

  // Leaving two days ends the multi-day event and clears the last links.
  assert.equal((await admin.del(`/events/${d3.id}/multi-day`)).status, 200);
  assert.equal(prevOf(ann3), null);
  assert.equal((await apiClient(url).get(`/events/${d1.id}`)).body.multiDay, null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM multi_day_events').get()?.n, 0);
});

test('deleting a day bridges the chain like unlinking', async (t) => {
  const { db, loginAs, day, prevOf } = await setup(t);
  const d1 = day('2026-05-02');
  const admin = await loginAs('admin');
  const d2 = (await admin.post(`/events/${d1.id}/next-day`, {})).body.event;
  const d3 = (await admin.post(`/events/${d2.id}/next-day`, {})).body.event;
  const repo = participantsRepo(db);
  const a1 = aParticipant(db, d1.id);
  const a2 = aParticipant(db, d2.id);
  const a3 = aParticipant(db, d3.id);
  repo.setPreviousDay(a2, a1);
  repo.setPreviousDay(a3, a2);
  const res = await admin.del(`/events/${d2.id}?confirm=${encodeURIComponent(d2.name)}`);
  assert.equal(res.status, 204);
  assert.equal(prevOf(a3), a1);
  const read = await admin.get(`/events/${d3.id}`);
  assert.equal(read.body.event.dayNumber, 2);
});

test('linking, a link edit and unlinking combine the days again (P14.4)', async (t) => {
  const { db, loginAs, day } = await setup(t);
  const admin = await loginAs('admin');
  const repo = participantsRepo(db);
  const sat = day('2026-07-04');
  const sun = day('2026-07-05');
  const best = (/** @type {number} */ id, /** @type {number} */ ms) =>
    db.prepare('UPDATE participants SET best_ms = ?, best_pax_ms = ? WHERE id = ?').run(ms, ms, id);
  const a1 = aParticipant(db, sat.id, { carNumber: '5' });
  const a2 = aParticipant(db, sun.id, { carNumber: '5' });
  best(a1, 50_000);
  best(a2, 45_000);
  const combinedMs = () => repo.combinedByEvent(sun.id).get(a2)?.combinedMs;

  // Linking auto-links nothing here (no member, different names), so day 2 stands alone.
  assert.equal(
    (await admin.post(`/events/${sun.id}/multi-day`, { previousEventId: sat.id })).status,
    200,
  );
  assert.equal(combinedMs(), 45_000);
  assert.equal(
    (await admin.patch(`/participants/${a2}`, { previousDayParticipantId: a1 })).status,
    200,
  );
  assert.equal(combinedMs(), 95_000);
  assert.equal(repo.combinedByEvent(sun.id).get(a2)?.rankCombinedOverall, 1);

  assert.equal((await admin.del(`/events/${sun.id}/multi-day`)).status, 200);
  assert.equal(combinedMs(), 0);
  assert.equal(repo.combinedByEvent(sun.id).get(a2)?.rankCombinedOverall, 0);
});

test('combined board: public read with drivers who didn’t come back, and CSV export (P14.5)', async (t) => {
  const { url, db, loginAs, day } = await setup(t);
  const admin = await loginAs('admin');
  const repo = participantsRepo(db);
  const sat = day('2026-08-01');
  const sun = day('2026-08-02');
  const best = (/** @type {number} */ id, /** @type {number} */ ms) =>
    db.prepare('UPDATE participants SET best_ms = ?, best_pax_ms = ? WHERE id = ?').run(ms, ms, id);
  const ada1 = aParticipant(db, sat.id, { carNumber: '1', firstName: 'Ada', lastName: 'One' });
  const bea1 = aParticipant(db, sat.id, { carNumber: '2', firstName: 'Bea', lastName: 'Two' });
  const cy1 = aParticipant(db, sat.id, { carNumber: '3', firstName: 'Cy', lastName: 'Three' });
  const ada2 = aParticipant(db, sun.id, { carNumber: '1', firstName: 'Ada', lastName: 'One' });
  const bea2 = aParticipant(db, sun.id, { carNumber: '2', firstName: 'Bea', lastName: 'Two' });
  repo.setPreviousDay(ada2, ada1);
  repo.setPreviousDay(bea2, bea1);
  best(ada1, 50_000);
  best(bea1, 49_000);
  best(cy1, 40_000);
  best(ada2, 45_000);
  best(bea2, 47_000);
  assert.equal(
    (await admin.post(`/events/${sun.id}/multi-day`, { previousEventId: sat.id })).status,
    200,
  );

  const anyone = apiClient(url);
  const { body } = await anyone.get(`/events/${sun.id}/combined`);
  assert.deepEqual(
    body.board.lines.map((/** @type {any} */ l) => [
      l.firstName,
      l.dayNumber,
      l.combinedMs,
      l.rankCombinedOverall,
      l.dayBestsMs,
    ]),
    [
      ['Ada', 2, 95_000, 1, [50_000, 45_000]],
      ['Bea', 2, 96_000, 2, [49_000, 47_000]],
      ['Cy', 1, 40_000, 0, [40_000, 0]],
    ],
  );
  assert.equal('email' in body.board.lines[0], false);
  assert.equal((await anyone.get(`/events/${sat.id}/combined`)).body.board, null);

  const csv = await fetch(`${url}/api/v1/events/${sun.id}/export.csv?board=combined-overall`, {
    headers: { cookie: admin.cookie ?? '' },
  });
  assert.equal(csv.status, 200);
  const rows = (await csv.text()).replace(/^﻿/, '').trim().split(/\r?\n/);
  assert.deepEqual(rows, [
    'FirstName,LastName,CarNumber,Class,Day 1,Day 2,Combined,Combined Indexed,Days,ClassRank,IndexRank,OverallRank,Changed class',
    'Ada,One,1,SS,50.000,45.000,95.000,95.000,2,1,1,1,',
    'Bea,Two,2,SS,49.000,47.000,96.000,96.000,2,2,2,2,',
    'Cy,Three,3,SS,40.000,,40.000,40.000,1,,,,',
  ]);
  const day1 = await fetch(`${url}/api/v1/events/${sat.id}/export.csv?board=combined-pax`, {
    headers: { cookie: admin.cookie ?? '' },
  });
  assert.equal(day1.status, 400);
});

test('a class change on day 2 rescores at once, so the combined PAX uses the new index (P14.4)', async (t) => {
  const { db, season, loginAs, day } = await setup(t);
  someClasses(db, season.id, [
    ['SS', 8000],
    ['STR', 9000],
  ]);
  const admin = await loginAs('admin');
  const repo = participantsRepo(db);
  const sat = day('2026-08-01');
  const sun = day('2026-08-02');
  const a1 = aParticipant(db, sat.id, { carNumber: '5', paxIndexE4: 8000 });
  const a2 = aParticipant(db, sun.id, { carNumber: '5', paxIndexE4: 8000 });
  assert.equal(
    (await admin.post(`/events/${sun.id}/multi-day`, { previousEventId: sat.id })).status,
    200,
  );
  assert.equal(
    (await admin.patch(`/participants/${a2}`, { previousDayParticipantId: a1 })).status,
    200,
  );
  for (const [event, rawMs] of /** @type {[typeof sat, number][]} */ ([
    [sat, 50_000],
    [sun, 45_000],
  ])) {
    assert.equal((await admin.post(`/events/${event.id}/queue`, { carNumber: '5' })).status, 201);
    assert.equal((await admin.post(`/events/${event.id}/finish`, { rawMs })).status, 200);
  }
  assert.equal(repo.combinedByEvent(sun.id).get(a2)?.combinedPaxMs, 76_000);
  assert.equal((await admin.patch(`/participants/${a2}`, { className: 'STR' })).status, 200);
  assert.equal(repo.combineRows(sun.id).find((r) => r.id === a2)?.bestPaxMs, 40_500);
  // The indexes now differ, so the days' PAX times are added: 40,000 + 40,500.
  assert.equal(repo.combinedByEvent(sun.id).get(a2)?.combinedPaxMs, 80_500);
});
