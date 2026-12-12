// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COMBINED_CHANGED_CLASS,
  COMBINED_MISSING,
  combinedPointsE3,
  combinedTopTimes,
  combineSegments,
} from '../../../src/domain/scoring/combined.js';

/** @typedef {import('../../../src/domain/scoring/combined.js').CombineDriver} CombineDriver */
/** @typedef {import('../../../src/domain/scoring/combined.js').SegmentBest} SegmentBest */

/**
 * One segment's best. PAX time defaults to the total × index, as a day would store it.
 * @param {number} bestMs
 * @param {{ index?: number, key?: string, paxMs?: number }} [o]
 * @returns {SegmentBest}
 */
const seg = (bestMs, { index = 10000, key = 'SS', paxMs } = {}) => ({
  bestMs,
  bestPaxMs: paxMs ?? Math.floor((bestMs * index) / 10000),
  paxIndexE4: index,
  classKey: key,
});

/**
 * @param {string} id
 * @param {(SegmentBest | null)[]} segments
 * @param {Partial<CombineDriver>} [more]
 * @returns {CombineDriver}
 */
const driver = (id, segments, more = {}) => ({
  id,
  carNumber: id.replace(/\D/g, '') || '0',
  className: 'SS',
  paxClass: '',
  isFun: false,
  isLadies: false,
  segments,
  ...more,
});

/**
 * @param {CombineDriver[]} drivers
 * @param {'unranked' | 'after'} [missingSegment]
 */
const combine = (drivers, missingSegment = 'unranked') =>
  Object.fromEntries(
    combineSegments({
      drivers,
      segmentCount: drivers[0].segments.length,
      rules: { missingSegment },
    }).map((r) => [r.id, r]),
  );

test('two days: combined time is the sum of each day’s best, ranked with gaps', () => {
  const r = combine([
    driver('a1', [seg(50_000), seg(48_000)]),
    driver('b2', [seg(49_000), seg(48_500)]),
    driver('c3', [seg(51_000), seg(50_000)]),
  ]);
  assert.equal(r.a1.combinedMs, 98_000);
  assert.equal(r.b2.combinedMs, 97_500);
  assert.deepEqual(
    ['a1', 'b2', 'c3'].map((id) => [
      r[id].rankCombinedOverall,
      r[id].diffCombinedOverallMs,
      r[id].diffPrevCombinedOverallMs,
    ]),
    [
      [2, 500, 500],
      [1, 0, 0],
      [3, 3_500, 3_000],
    ],
  );
  assert.equal(r.a1.combinedSegments, 2);
  assert.equal(r.a1.combinedFlags, 0);
});

test('three days add up too', () => {
  const r = combine([
    driver('a1', [seg(50_000), seg(48_000), seg(47_000)]),
    driver('b2', [seg(49_000), seg(48_500), seg(48_000)]),
  ]);
  assert.equal(r.a1.combinedMs, 145_000);
  assert.equal(r.b2.combinedMs, 145_500);
  assert.equal(r.a1.rankCombinedOverall, 1);
});

test('combined PAX: one index applies once to the combined time; different indexes add day PAX times', () => {
  const r = combine([
    // 0.8571 on both days: the index applies once to the 100_001 ms combined time (85_710), not
    // to each day (42_855 + 42_855 = 85_710 by chance here, but each floor can lose 1 ms).
    driver('a1', [seg(50_001, { index: 8571 }), seg(50_000, { index: 8571 })]),
    // A class change: each day's PAX time with that day's index.
    driver('b2', [seg(50_000, { index: 8000, key: 'STR' }), seg(50_000, { index: 9000 })]),
  ]);
  assert.equal(r.a1.combinedPaxMs, Math.floor((100_001 * 8571) / 10000));
  assert.equal(r.b2.combinedPaxMs, 40_000 + 45_000);
  assert.equal(r.b2.combinedFlags, COMBINED_CHANGED_CLASS);
});

test('missing a day, unranked: listed with what they have, no place on any board', () => {
  const r = combine([
    driver('a1', [seg(50_000), seg(48_000)]),
    driver('b2', [null, seg(40_000)]), // only came on day 2
    driver('c3', [seg(45_000), null]), // didn't come back
    driver('d4', [seg(0), seg(41_000)]), // entered day 1, every run a DNF
  ]);
  for (const id of ['b2', 'c3', 'd4']) {
    assert.equal(r[id].rankCombinedOverall, 0, id);
    assert.equal(r[id].rankCombinedPax, 0, id);
    assert.equal(r[id].rankCombinedClass, 0, id);
    assert.equal(r[id].combinedFlags, COMBINED_MISSING, id);
    assert.equal(r[id].combinedSegments, 1, id);
  }
  assert.equal(r.b2.combinedMs, 40_000);
  assert.equal(r.c3.combinedMs, 45_000);
  assert.equal(r.a1.rankCombinedOverall, 1);
  assert.equal(r.a1.rankCombinedClass, 1);
});

test('missing a day, after: placed after the full field by days, then time, with no gaps', () => {
  const r = combine(
    [
      driver('a1', [seg(50_000), seg(48_000), seg(47_000)]),
      driver('b2', [null, seg(40_000), seg(40_000)]),
      driver('c3', [seg(45_000), null, seg(30_000)]),
      driver('d4', [seg(10_000), null, null]),
      driver('e5', [null, null, null]),
    ],
    'after',
  );
  assert.deepEqual(
    ['a1', 'c3', 'b2', 'd4', 'e5'].map((id) => r[id].rankCombinedOverall),
    [1, 2, 3, 4, 0],
  );
  assert.deepEqual(
    ['a1', 'c3', 'b2', 'd4'].map((id) => r[id].rankCombinedClass),
    [1, 2, 3, 4],
  );
  assert.equal(r.c3.diffCombinedOverallMs, 0);
  assert.equal(r.c3.diffPrevCombinedOverallMs, 0);
  assert.equal(r.e5.combinedMs, 0);
});

test('class: grouped by the latest day’s class key, PAX classes on PAX time; a class change has no class place', () => {
  const r = combine([
    driver('a1', [seg(50_000, { key: 'SS' }), seg(50_000, { key: 'SS' })]),
    driver('b2', [seg(49_000, { key: 'SS' }), seg(49_000, { key: 'SS' })]),
    driver('c3', [seg(40_000, { key: 'STR' }), seg(40_000, { key: 'SS' })]),
    // Two classes sharing one PAX class rank together on PAX time.
    driver('d4', [seg(60_000, { index: 8000, key: 'N' }), seg(60_000, { index: 8000, key: 'N' })], {
      className: 'N1',
      paxClass: 'N',
    }),
    driver('e5', [seg(55_000, { index: 9000, key: 'N' }), seg(55_000, { index: 9000, key: 'N' })], {
      className: 'N2',
      paxClass: 'N',
    }),
  ]);
  assert.deepEqual(
    ['a1', 'b2', 'c3'].map((id) => r[id].rankCombinedClass),
    [2, 1, 0],
  );
  assert.equal(r.c3.combinedFlags, COMBINED_CHANGED_CLASS);
  assert.equal(r.c3.rankCombinedOverall, 1, 'a class change still counts overall');
  assert.equal(r.c3.rankCombinedPax, 1, 'and on PAX');
  // d4: 96_000 PAX; e5: 99_000 PAX, though e5 is faster on time.
  assert.equal(r.d4.rankCombinedClass, 1);
  assert.equal(r.e5.rankCombinedClass, 2);
  assert.equal(r.e5.diffCombinedClassMs, 3_000);
});

test('a class change to another class with the same key is not a change', () => {
  const r = combine([
    driver('a1', [seg(50_000, { key: 'N' }), seg(50_000, { key: 'N' })], {
      className: 'N2',
      paxClass: 'N',
    }),
  ]);
  assert.equal(r.a1.combinedFlags, 0);
  assert.equal(r.a1.rankCombinedClass, 1);
});

test('FUN drivers count overall but not on PAX', () => {
  const r = combine([
    driver('a1', [seg(40_000), seg(40_000)], { isFun: true }),
    driver('b2', [seg(50_000), seg(50_000)]),
  ]);
  assert.equal(r.a1.rankCombinedOverall, 1);
  assert.equal(r.a1.rankCombinedPax, 0);
  assert.equal(r.b2.rankCombinedPax, 1);
});

test('ties: the better single-day best wins; equal on every day shares the place', () => {
  const r = combine([
    driver('a1', [seg(50_000), seg(50_000)]),
    driver('b2', [seg(49_000), seg(51_000)]), // same total, better single day
    driver('c3', [seg(51_000), seg(49_000)]), // same as b2 the other way round: shares
    driver('d4', [seg(52_000), seg(49_000)]),
  ]);
  assert.deepEqual(
    ['b2', 'c3', 'a1', 'd4'].map((id) => r[id].rankCombinedOverall),
    [1, 1, 3, 4],
  );
  assert.equal(r.a1.diffPrevCombinedOverallMs, 0);
});

test('every driver is placed the same whatever order they come in, and inputs are not changed', () => {
  const drivers = [
    driver('a1', [seg(50_000), seg(48_000)]),
    driver('b2', [seg(49_000), null]),
    driver('c3', [seg(51_000), seg(50_000)]),
    driver('d4', [null, seg(47_000)]),
  ];
  const frozen = structuredClone(drivers);
  for (const rule of /** @type {const} */ (['unranked', 'after'])) {
    const forward = combine(drivers, rule);
    const backward = combine([...drivers].reverse(), rule);
    assert.deepEqual(forward, backward, rule);
  }
  assert.deepEqual(drivers, frozen);
});

test('combined top times: overall, PAX, men’s and ladies’ from placed drivers only', () => {
  const drivers = [
    driver('a1', [seg(50_000), seg(48_000)]),
    driver('b2', [seg(48_900, { index: 8000 }), seg(48_900, { index: 8000 })], { isLadies: true }),
    driver('c3', [seg(30_000), null], { isLadies: true }),
  ];
  const results = combineSegments({
    drivers,
    segmentCount: 2,
    rules: { missingSegment: 'unranked' },
  });
  assert.deepEqual(combinedTopTimes(results, drivers), {
    overall: { participantId: 'b2', ms: 97_800 },
    pax: { participantId: 'b2', ms: 78_240 },
    mens: { participantId: 'a1', ms: 98_000 },
    womens: { participantId: 'b2', ms: 97_800 },
  });
  assert.deepEqual(combinedTopTimes([], []).overall, { participantId: null, ms: 0 });
});

test('combined points: tables by combined place, best-time % in class, 0 without a place', () => {
  const lines = [
    {
      id: 'a',
      className: 'SS',
      paxClass: '',
      combinedMs: 100_000,
      combinedPaxMs: 80_000,
      rankCombinedClass: 1,
      rankCombinedPax: 2,
    },
    {
      id: 'b',
      className: 'SS',
      paxClass: '',
      combinedMs: 110_000,
      combinedPaxMs: 79_000,
      rankCombinedClass: 2,
      rankCombinedPax: 1,
    },
    {
      id: 'c',
      className: 'SS',
      paxClass: '',
      combinedMs: 40_000,
      combinedPaxMs: 32_000,
      rankCombinedClass: 0,
      rankCombinedPax: 0,
    },
  ];
  const table = {
    classPoints: [10, 9],
    paxPoints: [20, 18],
    classMethod: /** @type {const} */ ('table'),
    minClassPoints: 1,
    minPaxPoints: 2,
  };
  assert.deepEqual(Object.fromEntries(combinedPointsE3(lines, table)), {
    a: { classPointsE3: 10_000, paxPointsE3: 18_000 },
    b: { classPointsE3: 9_000, paxPointsE3: 20_000 },
    c: { classPointsE3: 0, paxPointsE3: 0 },
  });
  const pct = combinedPointsE3(lines, { ...table, classMethod: 'besttimediffpct' });
  assert.equal(pct.get('a')?.classPointsE3, 1_000_000);
  assert.equal(pct.get('b')?.classPointsE3, Math.floor((100_000 * 1_000_000) / 110_000));
});
