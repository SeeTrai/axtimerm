// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settleResults } from '../../src/domain/importers/rm/settled.js';

/** @param {Partial<import('../../src/domain/importers/rm/read.js').RmStoredResult>} o */
const stored = (o) =>
  /** @type {import('../../src/domain/importers/rm/read.js').RmStoredResult} */ ({
    bestTime: 0,
    bestPaxTime: 0,
    rankOverall: 0,
    rankClass: 0,
    rankPax: 0,
    classPoints: 0,
    paxPoints: 0,
    ...o,
  });
/** @param {number} id @param {object} [o] */
const entry = (id, o = {}) =>
  /** @type {any} */ ({ id, className: 'SS', paxClass: '', isLadies: false, isFun: false, ...o });

test('gaps follow the stored places, and never go below zero', () => {
  const { participants } = settleResults(
    [entry(1), entry(2), entry(3), entry(4)],
    new Map([
      [1, stored({ bestTime: 50, rankOverall: 1, rankClass: 1 })],
      // rm ranked this driver second with a time that is now faster than the leader's.
      [2, stored({ bestTime: 49.5, rankOverall: 2, rankClass: 2 })],
      [3, stored({ bestTime: 51.25, rankOverall: 3, rankClass: 3 })],
      [4, stored({})],
    ]),
  );
  assert.deepEqual(
    participants.map((p) => [p.rankOverall, p.diffOverallMs, p.diffPrevOverallMs]),
    [
      [1, 0, 0],
      [2, 0, 0],
      [3, 1250, 1750],
      [0, 0, 0],
    ],
  );
});

test('gaps in a PAX class are in PAX time', () => {
  const { participants } = settleResults(
    [entry(1, { paxClass: 'PRO' }), entry(2, { className: 'AS', paxClass: 'PRO' })],
    new Map([
      [1, stored({ bestTime: 50, bestPaxTime: 40, rankClass: 1 })],
      [2, stored({ bestTime: 48, bestPaxTime: 40.5, rankClass: 2 })],
    ]),
  );
  assert.equal(participants[1].diffClassMs, 500);
});
