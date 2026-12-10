// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { historyRow } from '../../../web/src/memberHistory.js';

/** @returns {import('../../../web/src/api/members.js').MemberEvent} */
const event = (
  /** @type {Partial<import('../../../web/src/api/members.js').MemberEvent>} */ f,
) => ({
  eventId: 1,
  eventName: 'Spring Solo',
  date: '2026-05-03',
  seasonId: 1,
  countsForPoints: true,
  participantId: 1,
  className: 'SS',
  carNumber: '7',
  isFun: false,
  classSize: 12,
  bestMs: 65432,
  bestPaxMs: 56075,
  totalRuns: 4,
  totalCones: 1,
  rankOverall: 5,
  rankClass: 2,
  rankPax: 3,
  classPointsE3: 97500,
  paxPointsE3: 98000,
  ...f,
});

test('historyRow: best time, class place, points and runs', () => {
  assert.deepEqual(historyRow(event({})), {
    best: '1:05.432',
    classPlace: '2 of 12',
    points: '97.5',
    runs: '4 runs, 1 cone',
  });
  assert.deepEqual(historyRow(event({ totalRuns: 1, totalCones: 0 })).runs, '1 run');
});

test('historyRow: no counted run yet, FUN, and events that count for no points', () => {
  assert.deepEqual(
    historyRow(event({ rankOverall: 0, rankClass: 0, totalRuns: 0, totalCones: 0 })),
    { best: '—', classPlace: '—', points: '—', runs: 'No runs' },
  );
  const fun = historyRow(event({ isFun: true }));
  assert.equal(fun.best, '1:05.432', 'a FUN driver still has a time');
  assert.equal(fun.classPlace, '—');
  assert.equal(fun.points, '—');
  assert.equal(historyRow(event({ countsForPoints: false })).points, '—');
});
