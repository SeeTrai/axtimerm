// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  boardOf,
  boardTimeText,
  classBoards,
  paxBoard,
  pointsAreSet,
  pointsText,
} from '../../../web/src/leaderboard.js';

/** @param {number} id @param {object} more */
const driver = (id, more = {}) => ({
  id,
  carNumber: String(id),
  firstName: `F${id}`,
  lastName: `L${id}`,
  className: 'SS',
  paxClass: '',
  isLadies: false,
  isFun: false,
  runGroupId: null,
  bestMs: 0,
  bestPaxMs: 0,
  totalRuns: 0,
  countedRuns: 0,
  totalCones: 0,
  rankOverall: 0,
  diffOverallMs: 0,
  diffPrevOverallMs: 0,
  rankPax: 0,
  diffPaxMs: 0,
  diffPrevPaxMs: 0,
  rankClass: 0,
  diffClassMs: 0,
  diffPrevClassMs: 0,
  classPointsE3: 0,
  paxPointsE3: 0,
  ...more,
});

test('pointsText drops the decimals of whole points and trailing zeros', () => {
  const cases = [
    [100_000, '100'],
    [0, '0'],
    [97_500, '97.5'],
    [987_654, '987.654'],
    [1_050, '1.05'],
    [5, '0.005'],
  ];
  for (const [e3, text] of cases) assert.equal(pointsText(/** @type {number} */ (e3)), text);
});

test('boardOf defaults to the class board', () => {
  assert.equal(boardOf('pax'), 'pax');
  assert.equal(boardOf('class'), 'class');
  assert.equal(boardOf(undefined), 'class');
  assert.equal(boardOf('nope'), 'class');
});

test('classBoards groups by class, by place, unplaced last with no points', () => {
  const list = [
    driver(1, { rankClass: 2, bestMs: 46_000, classPointsE3: 98_000 }),
    driver(2, { rankClass: 1, bestMs: 45_000, classPointsE3: 100_000 }),
    driver(3, { classPointsE3: 7_000 }),
    driver(4, { className: 'STR', rankClass: 1, bestMs: 44_000, classPointsE3: 100_000 }),
  ];
  const boards = classBoards(list);
  assert.deepEqual(
    boards.map((b) => b.key),
    ['SS', 'STR'],
  );
  assert.deepEqual(
    boards[0].rows.map((r) => [r.driver.id, r.place, r.timeMs, r.pointsE3]),
    [
      [2, 1, 45_000, 100_000],
      [1, 2, 46_000, 98_000],
      [3, 0, 0, 0],
    ],
  );
});

test('classBoards uses PAX times for a PAX class', () => {
  const list = [
    driver(1, { className: 'SM', paxClass: 'X', rankClass: 1, bestMs: 50_000, bestPaxMs: 42_000 }),
  ];
  const [board] = classBoards(list);
  assert.equal(board.usesPax, true);
  assert.equal(board.rows[0].timeMs, 42_000);
});

test('paxBoard lists only drivers with a PAX place, by place', () => {
  const list = [
    driver(1, { rankPax: 2, bestPaxMs: 40_000, paxPointsE3: 9_000 }),
    driver(2, { rankPax: 1, bestPaxMs: 39_000, paxPointsE3: 10_000 }),
    driver(3, { isFun: true, bestPaxMs: 38_000 }),
    driver(4),
  ];
  assert.deepEqual(
    paxBoard(list).map((r) => [r.driver.id, r.place, r.pointsE3]),
    [
      [2, 1, 10_000],
      [1, 2, 9_000],
    ],
  );
});

test('boardTimeText shows a dash without a time', () => {
  assert.equal(boardTimeText(45_123), '45.123');
  assert.equal(boardTimeText(0), '—');
});

test('pointsAreSet is false only when placed drivers all have 0 points', () => {
  assert.equal(pointsAreSet([]), true);
  assert.equal(pointsAreSet([driver(1)]), true);
  assert.equal(pointsAreSet([driver(1, { rankClass: 1 })]), false);
  assert.equal(pointsAreSet([driver(1, { rankClass: 1, paxPointsE3: 1000 })]), true);
});
