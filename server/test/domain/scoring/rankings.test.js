// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classGroupOf,
  rankClass,
  rankOverall,
  rankPax,
} from '../../../src/domain/scoring/rankings.js';

/** @type {import('../../../src/domain/scoring/types.js').SeasonRules} */
const season = {
  classPoints: [10, 9, 8],
  paxPoints: [20, 18],
  classMethod: 'table',
  minClassPoints: 1,
  minPaxPoints: 2,
};

/**
 * A driver for ranking. `times` are total times fastest first; PAX times default to the same.
 * @param {string} id
 * @param {number[]} times
 * @param {Partial<import('../../../src/domain/scoring/types.js').RankInput>} [more]
 */
function driver(id, times, more = {}) {
  const paxTimesMs = more.paxTimesMs ?? times;
  return {
    id,
    carNumber: id.replace(/\D/g, '') || '0',
    className: 'SS',
    paxClass: '',
    isFun: false,
    bestMs: times[0] ?? 0,
    bestPaxMs: paxTimesMs[0] ?? 0,
    timesMs: times,
    ...more,
    paxTimesMs,
  };
}

/**
 * @param {{ id: string | number }[]} list
 * @param {string} field
 */
const col = (list, field) =>
  Object.fromEntries(list.map((p) => [p.id, /** @type {any} */ (p)[field]]));

test('overall: fastest first, gaps to the leader and to the driver ahead', () => {
  const ranked = rankOverall([driver('d1', [46000]), driver('d2', [45000]), driver('d3', [47500])]);
  assert.deepEqual(col(ranked, 'rankOverall'), { d1: 2, d2: 1, d3: 3 });
  assert.deepEqual(col(ranked, 'diffOverallMs'), { d1: 1000, d2: 0, d3: 2500 });
  assert.deepEqual(col(ranked, 'diffPrevOverallMs'), { d1: 1000, d2: 0, d3: 1500 });
  assert.deepEqual(
    ranked.map((p) => p.id),
    ['d1', 'd2', 'd3'],
    'returned in the order given',
  );
});

test('overall: drivers without a time get rank 0 and no gaps; FUN drivers are ranked', () => {
  const ranked = rankOverall([
    driver('d1', []),
    driver('d2', [45000]),
    driver('d3', [44000], { isFun: true }),
  ]);
  assert.deepEqual(col(ranked, 'rankOverall'), { d1: 0, d2: 2, d3: 1 });
  assert.deepEqual(col(ranked, 'diffOverallMs'), { d1: 0, d2: 1000, d3: 0 });
});

test('ties: the next-best time decides, then a driver with another time beats one without', () => {
  const ranked = rankOverall([
    driver('d1', [45000, 47000]),
    driver('d2', [45000, 46000]),
    driver('d3', [45000]),
    driver('d4', [44000]),
  ]);
  assert.deepEqual(col(ranked, 'rankOverall'), { d4: 1, d2: 2, d1: 3, d3: 4 });
  assert.deepEqual(col(ranked, 'diffPrevOverallMs'), { d4: 0, d2: 1000, d1: 0, d3: 0 });
});

test('ties: drivers with all the same times share a place, and the next place is skipped', () => {
  const ranked = rankPax(
    [
      driver('d1', [45000, 46000]),
      driver('d2', [44000]),
      driver('d3', [45000, 46000]),
      driver('d4', [47000]),
    ],
    season,
  );
  assert.deepEqual(col(ranked, 'rankPax'), { d2: 1, d1: 2, d3: 2, d4: 4 });
  // Both share 2nd place's points; 4th is past the table, so the minimum.
  assert.deepEqual(col(ranked, 'paxPointsE3'), { d2: 20000, d1: 18000, d3: 18000, d4: 2000 });
});

test('PAX: on PAX time, FUN drivers left out, points by place with the minimum after the table', () => {
  const ranked = rankPax(
    [
      driver('d1', [45000], { paxTimesMs: [38000] }),
      driver('d2', [40000], { paxTimesMs: [39000] }),
      driver('d3', [41000], { paxTimesMs: [37000], isFun: true }),
      driver('d4', [50000], { paxTimesMs: [40000] }),
      driver('d5', []),
    ],
    season,
  );
  assert.deepEqual(col(ranked, 'rankPax'), { d1: 1, d2: 2, d3: 0, d4: 3, d5: 0 });
  assert.deepEqual(col(ranked, 'diffPaxMs'), { d1: 0, d2: 1000, d3: 0, d4: 2000, d5: 0 });
  assert.deepEqual(col(ranked, 'diffPrevPaxMs'), { d1: 0, d2: 1000, d3: 0, d4: 1000, d5: 0 });
  assert.deepEqual(col(ranked, 'paxPointsE3'), { d1: 20000, d2: 18000, d3: 0, d4: 2000, d5: 0 });
});

test('class groups: PAX class when set, else the class name without colons', () => {
  assert.equal(classGroupOf({ className: 'STR', paxClass: '' }), 'STR');
  assert.equal(classGroupOf({ className: 'ST:L', paxClass: '' }), 'STL');
  assert.equal(classGroupOf({ className: 'SS', paxClass: 'Street' }), 'Street');
});

test('class: raw-time classes rank on total time, PAX classes on PAX time', () => {
  const ranked = rankClass(
    [
      driver('s1', [45000]),
      driver('s2', [44000]),
      driver('l1', [46000], { className: 'ST:L' }),
      driver('l2', [47000], { className: 'STL' }),
      // A PAX class mixing two classes: d2 is slower on total but faster on PAX.
      driver('p1', [44000], { className: 'CS', paxClass: 'Street', paxTimesMs: [36000] }),
      driver('p2', [45000], { className: 'BS', paxClass: 'Street', paxTimesMs: [35500] }),
      driver('n1', [], { className: 'SS' }),
    ],
    season,
  );
  assert.deepEqual(col(ranked, 'rankClass'), { s1: 2, s2: 1, l1: 1, l2: 2, p1: 2, p2: 1, n1: 0 });
  assert.deepEqual(col(ranked, 'diffClassMs'), {
    s1: 1000,
    s2: 0,
    l1: 0,
    l2: 1000,
    p1: 500,
    p2: 0,
    n1: 0,
  });
  assert.deepEqual(col(ranked, 'diffPrevClassMs'), {
    s1: 1000,
    s2: 0,
    l1: 0,
    l2: 1000,
    p1: 500,
    p2: 0,
    n1: 0,
  });
  assert.deepEqual(col(ranked, 'classPointsE3'), {
    s1: 9000,
    s2: 10000,
    l1: 10000,
    l2: 9000,
    p1: 9000,
    p2: 10000,
    n1: 0,
  });
});

test('class points: a table shorter than the class falls back to the minimum', () => {
  const ranked = rankClass(
    [40000, 41000, 42000, 43000, 44000].map((t, i) => driver(`d${i + 1}`, [t])),
    season,
  );
  assert.deepEqual(col(ranked, 'classPointsE3'), {
    d1: 10000,
    d2: 9000,
    d3: 8000,
    d4: 1000,
    d5: 1000,
  });
});

test('class points by best-time percentage keep three decimals, truncated', () => {
  const ranked = rankClass(
    [driver('d1', [45000]), driver('d2', [46000]), driver('d3', [45001]), driver('d4', [90000])],
    { ...season, classMethod: 'besttimediffpct' },
  );
  assert.deepEqual(col(ranked, 'classPointsE3'), {
    d1: 1000000, // the winner gets 1000.000
    d2: 978260, // 45 / 46 × 1000 = 978.2608…
    d3: 999977, // 45 / 45.001 × 1000 = 999.9777…
    d4: 500000,
  });
});

test('best-time percentage: a PAX time of 0 wins with full points, not NaN', () => {
  const ranked = rankClass(
    [
      driver('d1', [1], { paxClass: 'Street', paxTimesMs: [0] }),
      driver('d2', [45000], { paxClass: 'Street', paxTimesMs: [38565] }),
    ],
    { ...season, classMethod: 'besttimediffpct' },
  );
  assert.deepEqual(col(ranked, 'classPointsE3'), { d1: 1000000, d2: 0 });
});

test('FUN drivers are ranked in their own class, as rm did', () => {
  const ranked = rankClass(
    [
      driver('f1', [50000], { className: 'FUN', isFun: true }),
      driver('f2', [49000], { className: 'FUN', isFun: true }),
    ],
    season,
  );
  assert.deepEqual(col(ranked, 'rankClass'), { f1: 2, f2: 1 });
});

test('rankings leave their input alone', () => {
  const input = Object.freeze([
    Object.freeze(driver('d1', [45000])),
    Object.freeze(driver('d2', [44000])),
  ]);
  rankOverall(input);
  rankPax(input, season);
  rankClass(input, season);
  assert.equal(/** @type {any} */ (input[0]).rankOverall, undefined);
});
