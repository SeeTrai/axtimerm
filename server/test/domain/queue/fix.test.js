// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishRun } from '../../../src/domain/queue/finish.js';
import {
  changeTimeMoveUp,
  deleteRun,
  deleteRunKeepTimes,
  swapDriver,
} from '../../../src/domain/queue/fix.js';
import { scoreEvent } from '../../../src/domain/scoring/event.js';
import { aQueueDriver, aQueueRun } from '../../builders.js';

/** @typedef {import('../../../src/domain/queue/state.js').EventState} EventState */

const clock = { now: 99000 };

/**
 * Runs 1–3 finished (41, 42, 43 s, run 2 with a cone), runs 4–5 queued.
 * @returns {EventState}
 */
const event = () => ({
  participants: [
    aQueueDriver(1),
    aQueueDriver(2),
    aQueueDriver(3),
    aQueueDriver(4),
    aQueueDriver(5),
    aQueueDriver(6, { className: 'STR', runGroupId: 2 }),
  ],
  runs: [
    aQueueRun(11, 1, 1, { rawMs: 41000 }),
    aQueueRun(12, 2, 2, { rawMs: 42000, cones: 1, coneHits: [{ station: 0, cones: 1 }] }),
    aQueueRun(13, 3, 3, { rawMs: 43000, splits: [20000] }),
    aQueueRun(14, 4, 4, { status: 'Q' }),
    aQueueRun(15, 5, 5, { status: 'Q' }),
  ],
});

/** @param {any} r */
function rows(r) {
  assert.equal(r.ok, true, JSON.stringify(r));
  return [.../** @type {EventState} */ (r.state).runs]
    .sort((a, b) => a.runNumber - b.runNumber)
    .map((x) => [x.id, x.runNumber, x.status, x.rawMs, x.cones]);
}

test('deleteRunKeepTimes: later runs take the time before them; the next queued car finishes', () => {
  // Run 12 never happened: its 42 s belonged to car 3, and car 3's 43 s to car 4.
  assert.deepEqual(rows(deleteRunKeepTimes(event(), { runId: 12 })), [
    [11, 1, 'F', 41000, 0],
    [13, 2, 'F', 42000, 0],
    [14, 3, 'F', 43000, 0],
    [15, 4, 'Q', 0, 0],
  ]);
});

test('deleteRunKeepTimes carries splits and finish stamps with the time', () => {
  const r = /** @type {any} */ (deleteRunKeepTimes(event(), { runId: 12 }));
  const run14 = r.state.runs.find((/** @type {any} */ x) => x.id === 14);
  assert.deepEqual([run14.splits, run14.finishedAt], [[20000], 3000]);
});

test('deleteRunKeepTimes on the last finished run moves its time to the next car', () => {
  assert.deepEqual(rows(deleteRunKeepTimes(event(), { runId: 13 })), [
    [11, 1, 'F', 41000, 0],
    [12, 2, 'F', 42000, 1],
    [14, 3, 'F', 43000, 0],
    [15, 4, 'Q', 0, 0],
  ]);
});

test('deleteRunKeepTimes with nothing after the run still deletes it (rm skipped it)', () => {
  const state = { ...event(), runs: event().runs.slice(0, 3) };
  assert.deepEqual(rows(deleteRunKeepTimes(state, { runId: 13 })), [
    [11, 1, 'F', 41000, 0],
    [12, 2, 'F', 42000, 1],
  ]);
});

test('deleteRunKeepTimes on a queued run just removes it', () => {
  assert.deepEqual(rows(deleteRunKeepTimes(event(), { runId: 14 })).at(-1), [15, 4, 'Q', 0, 0]);
  assert.equal(/** @type {any} */ (deleteRunKeepTimes(event(), { runId: 99 })).code, 'not_found');
});

test('changeTimeMoveUp: the new time goes on the run and the old times move down one run', () => {
  // Car 2's time was missed; 42 s was really car 3's, 43 s car 4's.
  assert.deepEqual(rows(changeTimeMoveUp(event(), { runId: 12, rawMs: 44000 }, clock)), [
    [11, 1, 'F', 41000, 0],
    [12, 2, 'F', 44000, 1],
    [13, 3, 'F', 42000, 0],
    [14, 4, 'F', 43000, 0],
    [15, 5, 'Q', 0, 0],
  ]);
});

test('changeTimeMoveUp on a queued run just finishes it', () => {
  assert.deepEqual(rows(changeTimeMoveUp(event(), { runId: 14, rawMs: 44000 }, clock)).slice(3), [
    [14, 4, 'F', 44000, 0],
    [15, 5, 'Q', 0, 0],
  ]);
});

test('changeTimeMoveUp with an empty queue drops nothing it can keep', () => {
  const state = { ...event(), runs: event().runs.slice(0, 3) };
  // With no queued car the last time has nowhere to go; the timer events keep it.
  assert.deepEqual(rows(changeTimeMoveUp(state, { runId: 13, rawMs: 44000 }, clock)), [
    [11, 1, 'F', 41000, 0],
    [12, 2, 'F', 42000, 1],
    [13, 3, 'F', 44000, 0],
  ]);
});

test('changeTimeMoveUp refuses a bad time or a missing run', () => {
  assert.equal(
    /** @type {any} */ (changeTimeMoveUp(event(), { runId: 12, rawMs: -1 }, clock)).code,
    'validation',
  );
  assert.equal(
    /** @type {any} */ (changeTimeMoveUp(event(), { runId: 99, rawMs: 1 }, clock)).code,
    'not_found',
  );
});

test('swapDriver moves a run to a driver in another class and run group; scoring uses their class', () => {
  const r = /** @type {any} */ (swapDriver(event(), { runId: 13, participantId: 6 }));
  assert.equal(r.ok, true);
  const run = r.state.runs.find((/** @type {any} */ x) => x.id === 13);
  assert.deepEqual([run.participantId, run.runGroupId], [6, 2]);
  const scored = scoreEvent({
    participants: r.state.participants.map((/** @type {any} */ p) => ({
      ...p,
      paxClass: '',
      paxIndexE4: p.className === 'STR' ? 8300 : 8570,
      isLadies: false,
      isFun: false,
    })),
    runs: r.state.runs,
    eventRules: { conePenaltyMs: 2000, maxRuns: 0 },
    seasonRules: {
      classPoints: [10],
      paxPoints: [10],
      classMethod: 'table',
      minClassPoints: 1,
      minPaxPoints: 1,
    },
  });
  assert.equal(scored.runs.find((x) => x.id === 13)?.paxMs, Math.floor((43000 * 8300) / 10000));
  assert.equal(scored.participants.find((p) => p.id === 6)?.rankClass, 1);
  assert.equal(scored.participants.find((p) => p.id === 3)?.totalRuns, 0);
});

test('swapDriver refuses to queue a driver twice, and unknown runs or drivers', () => {
  assert.equal(
    /** @type {any} */ (swapDriver(event(), { runId: 14, participantId: 5 })).code,
    'conflict',
  );
  // A finished run can go to a driver who is waiting in the queue.
  assert.equal(/** @type {any} */ (swapDriver(event(), { runId: 11, participantId: 5 })).ok, true);
  assert.equal(
    /** @type {any} */ (swapDriver(event(), { runId: 99, participantId: 5 })).code,
    'not_found',
  );
  assert.equal(
    /** @type {any} */ (swapDriver(event(), { runId: 11, participantId: 99 })).code,
    'not_found',
  );
  const same = event();
  assert.equal(/** @type {any} */ (swapDriver(same, { runId: 11, participantId: 1 })).state, same);
});

test('deleteRun removes a finished run and renumbers the rest; queued runs are refused', () => {
  assert.deepEqual(rows(deleteRun(event(), { runId: 12 })), [
    [11, 1, 'F', 41000, 0],
    [13, 2, 'F', 43000, 0],
    [14, 3, 'Q', 0, 0],
    [15, 4, 'Q', 0, 0],
  ]);
  assert.equal(/** @type {any} */ (deleteRun(event(), { runId: 14 })).code, 'conflict');
  assert.equal(/** @type {any} */ (deleteRun(event(), { runId: 99 })).code, 'not_found');
});

test('marking a run as a rerun renumbers the driver’s later runs when scored', () => {
  const state = event();
  state.runs.push(aQueueRun(16, 1, 6, { rawMs: 40000 }));
  /** @param {EventState} s */
  const numbers = (s) =>
    scoreEvent({
      participants: s.participants.map((p) => ({
        ...p,
        paxClass: '',
        paxIndexE4: 10000,
        isLadies: false,
        isFun: false,
      })),
      runs: s.runs,
      eventRules: { conePenaltyMs: 2000, maxRuns: 0 },
      seasonRules: {
        classPoints: [10],
        paxPoints: [10],
        classMethod: 'table',
        minClassPoints: 1,
        minPaxPoints: 1,
      },
    })
      .runs.filter((r) => r.participantId === 1)
      .map((r) => r.driverRunNumber);
  assert.deepEqual(numbers(state), [1, 2]);
  const r = /** @type {any} */ (finishRun(state, { runId: 11, penalty: 'rerun' }, clock));
  assert.deepEqual(numbers(r.state), [1, 1]);
});

test('fix operations do not change their input', () => {
  const state = event();
  const copy = structuredClone(state);
  deleteRunKeepTimes(state, { runId: 12 });
  changeTimeMoveUp(state, { runId: 12, rawMs: 1 }, clock);
  swapDriver(state, { runId: 13, participantId: 6 });
  deleteRun(state, { runId: 12 });
  assert.deepEqual(state, copy);
});
