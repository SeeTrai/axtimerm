// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  boxStates,
  coneBoxes,
  hitsText,
  stationCones,
  stationLabel,
} from '../../../web/src/coneCounter.js';

/** @typedef {import('../../../web/src/coneCounter.js').ConeRun} ConeRun */

/** @param {number} id @param {'Q' | 'F'} status @returns {ConeRun} */
const run = (id, status) => ({
  id,
  participantId: id,
  runNumber: id,
  status,
  rawMs: status === 'F' ? 45000 : 0,
  cones: 0,
  penalty: '',
});

test('coneBoxes shows the last finished runs then the queue, in run order', () => {
  const finished = [run(4, 'F'), run(1, 'F'), run(3, 'F'), run(2, 'F')];
  const queued = [run(6, 'Q'), run(5, 'Q')];
  assert.deepEqual(
    coneBoxes(finished, queued).map((r) => r.id),
    [2, 3, 4, 5, 6],
  );
  assert.deepEqual(
    coneBoxes(finished, queued, 1).map((r) => r.id),
    [4, 5, 6],
  );
  assert.deepEqual(coneBoxes([], []), []);
});

test('a car keeps its place when it finishes', () => {
  const before = coneBoxes([run(1, 'F'), run(2, 'F')], [run(3, 'Q'), run(4, 'Q')]);
  const after = coneBoxes([run(1, 'F'), run(2, 'F'), run(3, 'F')], [run(4, 'Q')]);
  assert.deepEqual(
    before.map((r) => r.id),
    after.map((r) => r.id),
  );
});

test('stationCones, hitsText and stationLabel', () => {
  const hits = [
    { station: 0, cones: 1 },
    { station: 7, cones: 2 },
  ];
  assert.equal(stationCones(hits, 7), 2);
  assert.equal(stationCones(hits, 3), 0);
  assert.equal(stationCones(undefined, 3), 0);
  assert.equal(hitsText(hits), '??: 1 · #7: 2');
  assert.equal(hitsText([]), '');
  assert.equal(stationLabel(0), '??');
  assert.equal(stationLabel(12), '#12');
});

test('coneBoxes keeps the last cars to finish, even out of turn, all in run order', () => {
  /** @param {number} id @param {number} finishedAt */
  const done = (id, finishedAt) => ({ ...run(id, 'F'), finishedAt });
  // Run 1 finished last (out of turn), after 2–4: it keeps its box, run 2 drops out.
  const finished = [done(2, 100), done(3, 200), done(4, 300), done(1, 400)];
  assert.deepEqual(
    coneBoxes(finished, [run(5, 'Q')]).map((r) => r.id),
    [1, 3, 4, 5],
  );
  // Run 3 finished while run 2 is still queued: the boxes stay in run order.
  assert.deepEqual(
    coneBoxes([done(1, 100), done(3, 200)], [run(2, 'Q'), run(4, 'Q')]).map((r) => r.id),
    [1, 2, 3, 4],
  );
});

test('boxStates: finished, on course (front of the queue), next, then queued', () => {
  const boxes = [
    { id: 1, status: /** @type {const} */ ('F') },
    { id: 2, status: /** @type {const} */ ('Q') },
    { id: 3, status: /** @type {const} */ ('Q') },
    { id: 4, status: /** @type {const} */ ('Q') },
  ];
  // Queue order differs from run order: 3 was moved to the front.
  const queue = [{ id: 3 }, { id: 2 }, { id: 4 }];
  assert.deepEqual(
    [...boxStates(boxes, queue, 1)],
    [
      [1, 'done'],
      [2, 'next'],
      [3, 'course'],
      [4, 'queued'],
    ],
  );
  assert.equal(boxStates(boxes, queue, 0).get(3), 'next');
  assert.equal(boxStates(boxes, queue, 5).get(4), 'course');
});
