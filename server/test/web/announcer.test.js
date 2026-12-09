// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  courseView,
  feedItems,
  leaderGapText,
  moveLabel,
  moveText,
  timeOffText,
} from '../../../web/src/announcer.js';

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
  ...more,
});
/** @param {number} id @param {number} participantId @param {object} more */
const run = (id, participantId, more = {}) => ({
  id,
  participantId,
  runNumber: id,
  driverRunNumber: 1,
  status: /** @type {'F'} */ ('F'),
  rawMs: 46000,
  cones: 0,
  penalty: /** @type {import('../../../web/src/timeKeeper.js').Penalty} */ (''),
  totalMs: 46000,
  paxMs: 40000,
  finishedAt: id,
  rankOverall: 2,
  rankClass: 2,
  rankPax: 2,
  rankOverallChange: 0,
  rankClassChange: 0,
  rankPaxChange: 0,
  timeOffBestMs: 0,
  timeOffPaxMs: 0,
  ...more,
});

test('the feed pairs each finish with its driver and the class leader now', () => {
  const results = [
    driver(1, { rankClass: 1, bestMs: 45000, bestPaxMs: 39000 }),
    driver(2, { rankClass: 2, bestMs: 46000 }),
    driver(3, { className: 'CS', paxClass: 'PRO', rankClass: 2, bestPaxMs: 41000 }),
    driver(4, { className: 'SS', paxClass: 'PRO', rankClass: 1, bestPaxMs: 39500 }),
  ];
  const runs = [
    run(13, 3, { paxMs: 41000 }),
    run(12, 2),
    run(11, 1, { rankClass: 1, totalMs: 45000 }),
    run(10.5, 2, { rankClass: 1 }), // led the class back then: no gap to today's leader
    run(10, 2, { status: 'Q' }),
    run(9, 2, { penalty: 'dnf' }),
  ];
  const feed = feedItems(runs, results);
  assert.deepEqual(
    feed.map((f) => [f.run.id, f.driver?.id, f.leader?.id ?? null, f.gapMs, f.usesPax, f.group]),
    [
      // A CS driver in PRO is placed within PRO, so the announcer says "P2 in PRO".
      [13, 3, 4, 1500, true, 'PRO'],
      [12, 2, 1, 1000, false, 'SS'],
      [11, 1, null, 0, false, 'SS'],
      [10.5, 2, null, 0, false, 'SS'],
      [9, 2, 1, 0, false, 'SS'],
    ],
  );
  assert.equal(leaderGapText(feed[1]), '+1.000 back of #1');
  assert.equal(leaderGapText(feed[2]), '');
  assert.equal(feedItems(runs, results, 2).length, 2);
  assert.equal(feedItems([run(1, 99)], results)[0].driver, null);
  assert.equal(feedItems([run(1, 99)], results)[0].group, null);
});

test('moves read as arrows (a negative change is up), time off as a cut', () => {
  assert.equal(moveText(-3), '▲3');
  assert.equal(moveText(1), '▼1');
  assert.equal(moveText(0), '');
  assert.equal(moveLabel(-3), 'up 3');
  assert.equal(moveLabel(2), 'down 2');
  assert.equal(moveLabel(0), '');
  assert.equal(timeOffText(512), '−0.512 off their best');
  assert.equal(timeOffText(0), '');
});

test('the first queued cars are on course, then up next', () => {
  assert.deepEqual(courseView([1, 2, 3, 4, 5, 6, 7, 8], 2, 3), {
    onCourse: [1, 2],
    upNext: [3, 4, 5],
  });
  assert.deepEqual(courseView([1], 3), { onCourse: [1], upNext: [] });
  assert.deepEqual(courseView([], 0), { onCourse: [], upNext: [] });
});
