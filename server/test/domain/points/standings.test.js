// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  compareFinishes,
  computeStandings,
  countedEvents,
  finishCounts,
  seasonOrder,
  subBoardRows,
} from '../../../src/domain/points/standings.js';

/** @param {number} id @param {string} date */
const ev = (id, date) => ({ id, date });

/**
 * @param {number} eventId
 * @param {number | null} memberId
 * @param {number} classPoints
 * @param {object} [more]
 * @returns {import('../../../src/domain/points/standings.js').PointsRow}
 */
const row = (eventId, memberId, classPoints, more = {}) => ({
  eventId,
  memberId,
  name: `Member ${memberId}`,
  className: 'SS',
  paxClass: '',
  isFun: false,
  classPointsE3: classPoints * 1000,
  paxPointsE3: classPoints * 1000,
  ...more,
});

const NO_LIMITS = { classMaxEvents: 0, paxMaxEvents: 0, eventsToQualify: 0 };

/** @param {import('../../../src/domain/points/standings.js').StandingsEntry[]} list */
const brief = (list) =>
  list.map((e) => [e.classKey, e.memberId, e.totalWithDropsE3 / 1000, e.rank]);

test('events count in date order, then id', () => {
  assert.deepEqual(
    seasonOrder([ev(3, '2026-05-01'), ev(1, '2026-06-01'), ev(2, '2026-05-01')]).map((e) => e.id),
    [2, 3, 1],
  );
});

test('drops: fewer events than N, exactly N, more than N; equal points keep the earlier event', () => {
  const a = (points) => points.map((p, i) => ({ eventId: i + 1, pointsE3: p }));
  assert.deepEqual([...countedEvents(a([5, 9]), 3)], [1, 2]);
  assert.deepEqual([...countedEvents(a([5, 9, 7]), 3)], [1, 2, 3]);
  assert.deepEqual([...countedEvents(a([5, 9, 7, 8]), 3)].sort(), [2, 3, 4]);
  assert.deepEqual([...countedEvents(a([7, 9, 7]), 2)].sort(), [1, 2], 'the earlier 7 counts');
  assert.deepEqual([...countedEvents(a([5, 9, 7]), 0)], [1, 2, 3], '0 = every event (rm: none)');

  const events = [
    ev(1, '2026-01-01'),
    ev(2, '2026-02-01'),
    ev(3, '2026-03-01'),
    ev(4, '2026-04-01'),
  ];
  const rows = [row(1, 7, 5), row(2, 7, 9), row(3, 7, 7), row(4, 7, 8)];
  const [entry] = computeStandings({
    events,
    rows,
    season: { classMaxEvents: 3, paxMaxEvents: 2, eventsToQualify: 0 },
  }).class;
  assert.equal(entry.totalE3, 29_000);
  assert.equal(entry.totalWithDropsE3, 24_000);
  assert.deepEqual(entry.droppedEventIds, [1]);
  assert.deepEqual(entry.perEventE3, { 1: 5000, 2: 9000, 3: 7000, 4: 8000 });
  assert.equal(entry.eventCount, 4);
  const [pax] = computeStandings({
    events,
    rows,
    season: { classMaxEvents: 3, paxMaxEvents: 2, eventsToQualify: 0 },
  }).pax;
  assert.equal(pax.totalWithDropsE3, 17_000, 'the PAX board has its own maximum');
});

test('only members score, never in FUN; class key is the PAX class when set', () => {
  const events = [ev(1, '2026-01-01')];
  const s = computeStandings({
    events,
    season: NO_LIMITS,
    rows: [
      row(1, null, 10),
      row(1, 2, 8, { isFun: true }),
      row(1, 3, 6, { className: 'CS', paxClass: 'PRO' }),
      row(1, 4, 9, { className: 'ST:L' }),
    ],
  });
  assert.deepEqual(brief(s.class), [
    ['PRO', 3, 6, 1],
    ['STL', 4, 9, 1],
  ]);
  assert.deepEqual(brief(s.pax), [
    ['', 4, 9, 1],
    ['', 3, 6, 2],
  ]);
});

test('dense ranking; class ties list fewer events first; other ties by name', () => {
  const events = [ev(1, '2026-01-01'), ev(2, '2026-02-01')];
  const s = computeStandings({
    events,
    season: NO_LIMITS,
    rows: [
      row(1, 1, 10),
      row(1, 2, 5),
      row(2, 2, 5),
      row(2, 3, 10, { name: 'Aaron' }),
      row(1, 4, 4),
    ],
  });
  // Member 1 and 3 have 10 in one event, member 2 has 10 in two: all share 1st; fewer events first.
  assert.deepEqual(brief(s.class), [
    ['SS', 3, 10, 1],
    ['SS', 1, 10, 1],
    ['SS', 2, 10, 1],
    ['SS', 4, 4, 2],
  ]);
  // PAX: no event-count rule, so name order (Aaron before Member 1, Member 2).
  assert.deepEqual(
    s.pax.map((e) => [e.memberId, e.rank]),
    [
      [3, 1],
      [1, 1],
      [2, 1],
      [4, 2],
    ],
  );
});

test('a class change mid-season gives two class entries but one PAX entry', () => {
  const events = [ev(1, '2026-01-01'), ev(2, '2026-02-01')];
  const s = computeStandings({
    events,
    season: NO_LIMITS,
    rows: [row(1, 1, 10), row(2, 1, 8, { className: 'STR' })],
  });
  assert.deepEqual(brief(s.class), [
    ['SS', 1, 10, 1],
    ['STR', 1, 8, 1],
  ]);
  assert.deepEqual(brief(s.pax), [['', 1, 18, 1]]);
});

test('events to qualify: listed, marked, ranked after every qualified driver', () => {
  const events = [ev(1, '2026-01-01'), ev(2, '2026-02-01'), ev(3, '2026-03-01')];
  const s = computeStandings({
    events,
    season: { classMaxEvents: 0, paxMaxEvents: 0, eventsToQualify: 2 },
    rows: [row(1, 1, 3), row(2, 1, 3), row(3, 2, 10), row(1, 3, 2), row(3, 3, 2)],
  });
  assert.deepEqual(
    s.class.map((e) => [e.memberId, e.qualified, e.rank]),
    [
      [1, true, 1],
      [3, true, 2],
      [2, false, 3],
    ],
  );
});

test('prior rank and rank change come from the standings before the latest event', () => {
  const events = [ev(1, '2026-01-01'), ev(2, '2026-02-01'), ev(3, '2026-03-01')];
  const s = computeStandings({
    events,
    season: NO_LIMITS,
    rows: [
      row(1, 1, 10),
      row(1, 2, 8),
      row(2, 2, 8),
      // Member 1 misses event 2 and comes back; member 3 is new at event 3.
      row(3, 1, 10),
      row(3, 3, 30),
    ],
  });
  assert.deepEqual(
    s.class.map((e) => [e.memberId, e.rank, e.priorRank, e.rankChange]),
    [
      [3, 1, null, null],
      [1, 2, 2, 0],
      [2, 3, 1, -2],
    ],
  );
  assert.deepEqual(s.eventIds, [1, 2, 3]);
  // A missed event in the middle has no points entry.
  assert.deepEqual(s.class.find((e) => e.memberId === 1)?.perEventE3, { 1: 10_000, 3: 10_000 });
});

test('a member entered twice in one event counts it once, with the better result', () => {
  const s = computeStandings({
    events: [ev(1, '2026-01-01')],
    season: NO_LIMITS,
    rows: [row(1, 1, 4), row(1, 1, 9)],
  });
  assert.deepEqual(
    s.class.map((e) => [e.totalE3, e.eventCount]),
    [[9000, 1]],
  );
});

test('rows of events that do not count are ignored; no events means empty boards', () => {
  const s = computeStandings({
    events: [ev(1, '2026-01-01')],
    season: NO_LIMITS,
    rows: [row(1, 1, 4), row(2, 1, 9)],
  });
  assert.equal(s.class[0].totalE3, 4000);
  assert.deepEqual(computeStandings({ events: [], rows: [row(1, 1, 4)], season: NO_LIMITS }), {
    eventIds: [],
    class: [],
    pax: [],
    ladies: [],
    rookie: [],
  });
});

test('finishCounts and compareFinishes: more wins first, then more 2nds', () => {
  assert.deepEqual(finishCounts([2, 0, 1, 2, 4]), [1, 2, 0, 1]);
  assert.deepEqual(finishCounts([]), []);
  assert.ok(compareFinishes([1], [0, 5]) < 0);
  assert.ok(compareFinishes([1, 1], [1, 0, 3]) < 0);
  assert.ok(compareFinishes([0, 0, 1], [0, 0, 0, 2]) < 0);
  assert.equal(compareFinishes([1, 0], [1]), 0);
});

test("tie rule 'finishes': countback over counted events breaks ties; still tied share", () => {
  const events = [ev(1, '2026-01-01'), ev(2, '2026-02-01'), ev(3, '2026-03-01')];
  // Members 1, 2, 3 and 4 all end on 18 points.
  const rows = [
    row(1, 1, 10, { classPlace: 1, paxPlace: 2 }),
    row(2, 1, 8, { classPlace: 3, paxPlace: 3 }),
    row(1, 2, 9, { classPlace: 2, paxPlace: 1 }),
    row(2, 2, 9, { classPlace: 2, paxPlace: 1 }),
    row(2, 3, 10, { classPlace: 1, paxPlace: 2 }),
    row(3, 3, 8, { classPlace: 3, paxPlace: 3 }),
    // Member 4's win is dropped (best 2 count: 9 + 9), so it doesn't count back.
    row(1, 4, 9, { classPlace: 2, paxPlace: 4 }),
    row(2, 4, 9, { classPlace: 2, paxPlace: 4 }),
    row(3, 4, 9, { classPlace: 1, paxPlace: 4 }),
  ];
  const season = {
    ...NO_LIMITS,
    classMaxEvents: 2,
    paxMaxEvents: 2,
    standingsTieRule: /** @type {const} */ ('finishes'),
  };
  const s = computeStandings({ events, season, rows });
  // Class: 1 and 3 each have a win and a 3rd (tied, by name); 2 and 4 count two 2nds each.
  assert.deepEqual(brief(s.class), [
    ['SS', 1, 18, 1],
    ['SS', 3, 18, 1],
    ['SS', 2, 18, 2],
    ['SS', 4, 18, 2],
  ]);
  // PAX: 2 has two wins; 1 and 3 a 2nd and a 3rd; 4 two 4ths.
  assert.deepEqual(
    s.pax.map((e) => [e.memberId, e.rank]),
    [
      [2, 1],
      [1, 2],
      [3, 2],
      [4, 3],
    ],
  );
  // The default rule ('rm') shares 1st among all four on both boards.
  const rm = computeStandings({
    events,
    season: { ...season, standingsTieRule: /** @type {const} */ ('rm') },
    rows,
  });
  assert.deepEqual(
    rm.pax.map((e) => e.rank),
    [1, 1, 1, 1],
  );
});

test('two entries with equal points in one event keep the better place for countback', () => {
  const events = [ev(1, '2026-01-01')];
  const season = { ...NO_LIMITS, standingsTieRule: /** @type {const} */ ('finishes') };
  const second = row(1, 1, 9, { classPlace: 2, paxPlace: 2 });
  const win = row(1, 1, 9, { classPlace: 1, paxPlace: 1 });
  const rival = row(1, 2, 9, { classPlace: 2, paxPlace: 3 });
  for (const rows of [
    [second, win, rival],
    [win, second, rival],
  ]) {
    const s = computeStandings({ events, season, rows });
    assert.deepEqual(
      s.class.map((e) => [e.memberId, e.rank]),
      [
        [1, 1],
        [2, 2],
      ],
    );
  }
});

test('ladies board: each event re-placed among the ladies on PAX order, points from the PAX table', () => {
  const season = { ...NO_LIMITS, paxPoints: [10, 8, 6], minPaxPoints: 1 };
  const rows = [
    // Event 1: PAX places 1 (a man), 2 and 3 (ladies), 4 (lady with no member), 5 (lady, FUN).
    row(1, 1, 0, { paxPlace: 1 }),
    row(1, 2, 0, { paxPlace: 2, isLadies: true }),
    row(1, 3, 0, { paxPlace: 3, isLadies: true }),
    row(1, null, 0, { paxPlace: 4, isLadies: true }),
    row(1, 5, 0, { paxPlace: 0, isLadies: true, isFun: true }),
    // Event 2: two ladies tie on PAX (place 2), one more lady after them, one with no time.
    row(2, 3, 0, { paxPlace: 2, isLadies: true }),
    row(2, 2, 0, { paxPlace: 2, isLadies: true }),
    row(2, null, 0, { paxPlace: 4, isLadies: true }),
    row(2, 6, 0, { paxPlace: 0, isLadies: true }),
    row(2, 7, 0, { paxPlace: 5, isLadies: true }),
  ];
  assert.deepEqual(
    subBoardRows(rows, 'isLadies', season).map((r) => [
      r.eventId,
      r.memberId,
      r.paxPlace,
      r.paxPointsE3,
    ]),
    [
      [1, 2, 1, 10_000],
      [1, 3, 2, 8_000],
      [1, null, 3, 6_000],
      [2, 3, 1, 10_000],
      [2, 2, 1, 10_000],
      [2, null, 3, 6_000],
      [2, 6, 0, 0],
      [2, 7, 4, 1_000],
    ],
  );
  const s = computeStandings({ events: [ev(1, '2026-04-01'), ev(2, '2026-05-01')], rows, season });
  assert.deepEqual(
    s.ladies.map((e) => [e.memberId, e.totalE3 / 1000, e.rank, e.classKey]),
    [
      [2, 20, 1, ''],
      [3, 18, 2, ''],
      [7, 1, 3, ''],
      [6, 0, 4, ''],
    ],
  );
  assert.deepEqual(s.rookie, []);
});

test('rookie board counts only the events a member ran as a rookie', () => {
  const season = { ...NO_LIMITS, paxPoints: [10, 8], minPaxPoints: 0 };
  const rows = [
    row(1, 1, 0, { paxPlace: 3, isRookie: true }),
    row(1, 2, 0, { paxPlace: 5, isRookie: true }),
    // Member 1 is no longer a rookie at event 2.
    row(2, 1, 0, { paxPlace: 1 }),
    row(2, 2, 0, { paxPlace: 4, isRookie: true }),
  ];
  const s = computeStandings({ events: [ev(1, '2026-04-01'), ev(2, '2026-05-01')], rows, season });
  assert.deepEqual(
    s.rookie.map((e) => [e.memberId, e.eventCount, e.totalE3 / 1000, e.rank, e.priorRank]),
    [
      [2, 2, 18, 1, 2],
      [1, 1, 10, 2, 1],
    ],
  );
});
