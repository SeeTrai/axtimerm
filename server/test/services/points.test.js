// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventsRepo } from '../../src/db/repos/events.js';
import { membersRepo } from '../../src/db/repos/members.js';
import { multiDayRepo } from '../../src/db/repos/multiDay.js';
import { participantsRepo } from '../../src/db/repos/participants.js';
import { pointsTablesRepo } from '../../src/db/repos/pointsTables.js';
import { seasonsRepo } from '../../src/db/repos/seasons.js';
import { createHub } from '../../src/realtime/hub.js';
import { createPointsService } from '../../src/services/points.js';
import { createTimingService } from '../../src/services/timing.js';
import { aClub, aMember, anEvent, aParticipant, aSeason } from '../builders.js';
import { testDb } from '../helpers/db.js';

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const db = testDb(t);
  const club = aClub(db);
  const season = aSeason(db, club.id);
  pointsTablesRepo(db).replace(season.id, { class: [10, 9, 8], pax: [10, 9, 8] });
  const ada = aMember(db, club.id, { firstName: 'Ada', lastName: 'Lane' });
  const bea = aMember(db, club.id, { firstName: 'Bea', lastName: 'Moss' });
  const timing = createTimingService({ db, hub: createHub({ clock: () => 0 }), clock: () => 0 });
  const points = createPointsService({ db });
  const who = { actor: 'keeper' };
  /** One event where Ada and Bea each run once with the given raw times. */
  const anEventWith = (/** @type {string} */ date, /** @type {number[]} */ [adaMs, beaMs]) => {
    const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { date });
    aParticipant(db, event.id, {
      carNumber: '1',
      memberId: ada.id,
      firstName: 'Ada',
      lastName: 'Lane',
    });
    aParticipant(db, event.id, {
      carNumber: '2',
      memberId: bea.id,
      firstName: 'Bea',
      lastName: 'Moss',
    });
    for (const [car, rawMs] of [
      ['1', adaMs],
      ['2', beaMs],
    ]) {
      assert.equal(
        timing.apply(event.id, 'queueAdd', { carNumber: car, session: 1 }, who).ok,
        true,
      );
      assert.equal(timing.apply(event.id, 'finishNext', { rawMs }, who).ok, true);
    }
    return event;
  };
  return { db, club, season, ada, bea, timing, points, anEventWith, who };
}

/** @param {import('../../src/domain/points/standings.js').StandingsEntry[]} board */
const brief = (board) => board.map((e) => [e.name, e.totalE3 / 1000, e.rank]);

test('finishing a run in a counting event updates the season standings', (t) => {
  const { season, points, anEventWith } = setup(t);
  assert.deepEqual(points.standings(season.id), {
    eventIds: [],
    class: [],
    pax: [],
    ladies: [],
    rookie: [],
  });
  anEventWith('2026-04-01', [45_000, 46_000]);
  const second = anEventWith('2026-05-01', [47_000, 44_000]);
  const s = points.standings(season.id);
  assert.deepEqual(s?.eventIds.length, 2);
  // Ada: 10 + 9, Bea: 9 + 10. Tied on 19, so they share first; same events, so name order.
  assert.deepEqual(brief(s?.class ?? []), [
    ['Ada Lane', 19, 1],
    ['Bea Moss', 19, 1],
  ]);
  assert.deepEqual(
    s?.class.map((e) => e.priorRank),
    [1, 2],
  );
  assert.ok(second);
  assert.equal(points.standings(999), null);
});

test('toggling counts-for-points takes the event out of the standings and back', (t) => {
  const { db, season, points, anEventWith } = setup(t);
  anEventWith('2026-04-01', [45_000, 46_000]);
  const practice = anEventWith('2026-05-01', [47_000, 44_000]);
  const events = eventsRepo(db);
  events.update(practice.id, { countsForPoints: false });
  assert.deepEqual(brief(points.standings(season.id)?.class ?? []), [
    ['Ada Lane', 10, 1],
    ['Bea Moss', 9, 2],
  ]);
  events.update(practice.id, { countsForPoints: true });
  assert.equal(points.standings(season.id)?.eventIds.length, 2);
});

test('season recalculation applies new points tables, recounts members, and is idempotent', (t) => {
  const { db, season, ada, points, timing, anEventWith } = setup(t);
  anEventWith('2026-04-01', [45_000, 46_000]);
  anEventWith('2026-05-01', [45_000, 46_000]);
  pointsTablesRepo(db).replace(season.id, { class: [20, 15], pax: [20, 15] });
  // Points are on the entries, so nothing changes until the events are rescored.
  assert.equal(points.standings(season.id)?.class[0].totalE3, 20_000);
  const first = points.recalcSeason(season.id, { timing, actor: 'admin' });
  assert.deepEqual(first, { events: 2, settled: 0, members: 2 });
  const after = points.standings(season.id);
  assert.equal(after?.class[0].totalE3, 40_000);
  assert.deepEqual(
    {
      events: membersRepo(db).getById(ada.id)?.totalEvents,
      runs: membersRepo(db).getById(ada.id)?.totalRuns,
    },
    { events: 2, runs: 2 },
  );
  points.recalcSeason(season.id, { timing, actor: 'admin' });
  assert.deepEqual(points.standings(season.id), after);
  assert.equal(points.recalcSeason(999, { timing, actor: 'admin' }), null);
});

test('standings as of an event leave later events out; a non-counting event cuts at its date', (t) => {
  const { db, season, points, anEventWith } = setup(t);
  const first = anEventWith('2026-04-01', [45_000, 46_000]);
  const practice = anEventWith('2026-04-15', [45_000, 46_000]);
  eventsRepo(db).update(practice.id, { countsForPoints: false });
  anEventWith('2026-05-01', [47_000, 44_000]);
  assert.deepEqual(
    points.events(season.id).map((e) => e.date),
    ['2026-04-01', '2026-05-01'],
  );
  assert.equal(points.events(season.id)[0].name, first.name);
  for (const asOf of [first, practice]) {
    const s = points.standings(season.id, { asOf });
    assert.deepEqual(s?.eventIds, [first.id]);
    assert.deepEqual(brief(s?.class ?? []), [
      ['Ada Lane', 10, 1],
      ['Bea Moss', 9, 2],
    ]);
  }
});

test('event ranks give each member entry its season place as of that event', (t) => {
  const { db, season, points, anEventWith } = setup(t);
  const first = anEventWith('2026-04-01', [45_000, 46_000]);
  const second = anEventWith('2026-05-01', [47_000, 44_000]);
  // A driver who isn't a member never has a season rank.
  aParticipant(db, second.id, { carNumber: '9', memberId: null });
  const ranks = (/** @type {typeof first} */ e) =>
    points
      .eventRanks({ ...e, seasonId: season.id })
      .map((r) => [r.classRank, r.classTotalE3 / 1000, r.paxRank, r.paxTotalE3 / 1000]);
  assert.deepEqual(ranks(first), [
    [1, 10, 1, 10],
    [2, 9, 2, 9],
  ]);
  assert.deepEqual(ranks(second), [
    [1, 19, 1, 19],
    [1, 19, 1, 19],
  ]);
  assert.deepEqual(points.eventRanks({ id: 999, date: '2026-01-01', seasonId: 999 }), []);
});

test('ladies and rookie boards read the entry flags and place drivers with the PAX table', (t) => {
  const { db, club, season, ada, bea, points, timing, who } = setup(t);
  const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { date: '2026-04-01' });
  const cal = aMember(db, club.id, { firstName: 'Cal', lastName: 'Reed' });
  for (const [carNumber, member, flags] of /** @type {const} */ ([
    ['1', ada, { isLadies: true }],
    ['2', bea, { isLadies: true, isRookie: true }],
    ['3', cal, { isRookie: true }],
  ])) {
    aParticipant(db, event.id, {
      carNumber,
      memberId: member.id,
      firstName: member.firstName,
      lastName: member.lastName,
      ...flags,
    });
  }
  // Cal is fastest on PAX, then Ada, then Bea.
  for (const [car, rawMs] of [
    ['3', 44_000],
    ['1', 45_000],
    ['2', 46_000],
  ]) {
    timing.apply(event.id, 'queueAdd', { carNumber: String(car), session: 1 }, who);
    timing.apply(event.id, 'finishNext', { rawMs }, who);
  }
  const s = points.standings(season.id);
  // PAX table [10, 9, 8]: Ada is 1st among the ladies, Bea 2nd; Cal 1st among rookies, Bea 2nd.
  assert.deepEqual(brief(s?.ladies ?? []), [
    ['Ada Lane', 10, 1],
    ['Bea Moss', 9, 2],
  ]);
  assert.deepEqual(brief(s?.rookie ?? []), [
    ['Cal Reed', 10, 1],
    ['Bea Moss', 9, 2],
  ]);
  const ranks = points.eventRanks({ ...event, seasonId: season.id });
  assert.deepEqual(
    ranks.map((r) => [r.ladiesRank, r.rookieRank]),
    [
      [1, null],
      [2, 2],
      [null, 1],
    ],
  );
  // Qualification is per board: with two events to qualify, one rookie event isn't enough.
  seasonsRepo(db).update(season.id, { eventsToQualify: 2 });
  const later = anEvent(db, { clubId: club.id, seasonId: season.id }, { date: '2026-05-01' });
  aParticipant(db, later.id, { carNumber: '3', memberId: cal.id });
  timing.apply(later.id, 'queueAdd', { carNumber: '3', session: 1 }, who);
  timing.apply(later.id, 'finishNext', { rawMs: 44_000 }, who);
  const [calRank] = points.eventRanks({ ...later, seasonId: season.id });
  assert.deepEqual(
    [calRank.paxQualified, calRank.rookieRank, calRank.rookieQualified],
    [true, 1, false],
  );
});

test('event ranks say per board whether the driver has qualified', (t) => {
  const { db, club, season, ada, points, timing, who } = setup(t);
  seasonsRepo(db).update(season.id, { eventsToQualify: 2 });
  /** One event where Ada runs once in the given class. */
  const run = (/** @type {string} */ date, /** @type {string} */ className) => {
    const event = anEvent(db, { clubId: club.id, seasonId: season.id }, { date });
    aParticipant(db, event.id, { carNumber: '1', memberId: ada.id, className });
    timing.apply(event.id, 'queueAdd', { carNumber: '1', session: 1 }, who);
    timing.apply(event.id, 'finishNext', { rawMs: 45_000 }, who);
    return event;
  };
  run('2026-04-01', 'SS');
  const second = run('2026-05-01', 'STR');
  // Two events on PAX, but one in each class.
  const [rank] = points.eventRanks({ ...second, seasonId: season.id });
  assert.deepEqual([rank.classKey, rank.classQualified, rank.paxQualified], ['STR', false, true]);
});

test('multi-day: the weekend is one points event from combined places, or each day counts (P14.6)', (t) => {
  const { db, club, season, points, anEventWith, timing } = setup(t);
  const sat = anEventWith('2026-06-06', [50_000, 49_000]);
  const sun = anEventWith('2026-06-07', [45_000, 47_000]);
  const cy = aMember(db, club.id, { firstName: 'Cy', lastName: 'Park' });
  aParticipant(db, sat.id, { carNumber: '3', memberId: cy.id, firstName: 'Cy', lastName: 'Park' });
  assert.equal(
    timing.apply(sat.id, 'queueAdd', { carNumber: '3', session: 1 }, { actor: 'k' }).ok,
    true,
  );
  assert.equal(timing.apply(sat.id, 'finishNext', { rawMs: 40_000 }, { actor: 'k' }).ok, true);
  const days = multiDayRepo(db);
  const group = days.create({
    eventId: sat.id,
    clubId: club.id,
    seasonId: season.id,
    name: 'Twin',
  });
  days.appendDay(group.id, sun.id);
  const repo = participantsRepo(db);
  const byCar = (/** @type {number} */ eventId) =>
    new Map(repo.listByEvent(eventId).map((p) => [p.carNumber, p.id]));
  const day1 = byCar(sat.id);
  for (const [car, id] of byCar(sun.id))
    repo.setPreviousDay(id, /** @type {number} */ (day1.get(car)));
  timing.recombine(group.id);

  // Combined (the default): Ada 95, Bea 96; Cy has no day 2, so no place under "unranked".
  assert.deepEqual(
    points.events(season.id).map((e) => e.name),
    ['Twin'],
  );
  assert.deepEqual(brief(/** @type {any} */ (points.standings(season.id)).class), [
    ['Ada Lane', 10, 1],
    ['Bea Moss', 9, 2],
    ['Cy Park', 0, 3],
  ]);
  // "after": Cy is placed after everyone with both days and scores from that place.
  days.update(group.id, { missingDay: 'after' });
  assert.deepEqual(brief(/** @type {any} */ (points.standings(season.id)).pax), [
    ['Ada Lane', 10, 1],
    ['Bea Moss', 9, 2],
    ['Cy Park', 8, 3],
  ]);
  // Each day on its own: two columns, each with its own points.
  days.update(group.id, { pointsFrom: 'each_day', missingDay: 'unranked' });
  assert.equal(points.events(season.id).length, 2);
  // Day 1: Cy 10, Bea 9, Ada 8; day 2: Ada 10, Bea 9.
  assert.deepEqual(
    brief(/** @type {any} */ (points.standings(season.id)).class).map(([name, total]) => [
      name,
      total,
    ]),
    [
      ['Ada Lane', 18],
      ['Bea Moss', 18],
      ['Cy Park', 10],
    ],
  );
});
