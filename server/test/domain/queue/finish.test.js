// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  finishNext,
  finishRun,
  leftCourse,
  quickChange,
  resetFinish,
} from '../../../src/domain/queue/finish.js';
import { aQueueDriver, aQueueRun } from '../../builders.js';

/** @typedef {import('../../../src/domain/queue/state.js').EventState} EventState */

const clock = { now: 99000 };

/** @returns {EventState} */
const event = () => ({
  participants: [1, 2, 3].map((id) => aQueueDriver(id)),
  runs: [
    aQueueRun(11, 1, 1, { rawMs: 46000 }),
    aQueueRun(12, 2, 2, { status: 'Q', cones: 1, coneHits: [{ station: 3, cones: 1 }] }),
    aQueueRun(13, 3, 3, { status: 'Q' }),
  ],
});

/** @template T @param {T} r @returns {Extract<T, { ok: true }>} */
function ok(r) {
  assert.equal(/** @type {any} */ (r).ok, true, JSON.stringify(r));
  return /** @type {any} */ (r);
}

/** @param {EventState} state @param {number} id */
const runOf = (state, id) => state.runs.find((r) => r.id === id);

test('finishNext gives the time to the lowest-numbered queued run', () => {
  const r = ok(finishNext(event(), { rawMs: 47123, splits: [12000] }, clock));
  assert.equal(r.matchedRunId, 12);
  const run = runOf(r.state, 12);
  assert.deepEqual(
    [run?.status, run?.rawMs, run?.splits, run?.finishedAt, run?.cones],
    ['F', 47123, [12000], 99000, 1],
  );
  assert.equal(runOf(r.state, 13)?.status, 'Q');
});

test('finishNext goes by run number, not by list order', () => {
  const state = event();
  state.runs.reverse();
  assert.equal(ok(finishNext(state, { rawMs: 47000 }, clock)).matchedRunId, 12);
});

test('finishNext with an empty queue keeps the state and matches nothing', () => {
  const state = { ...event(), runs: event().runs.slice(0, 1) };
  const r = ok(finishNext(state, { rawMs: 47000 }, clock));
  assert.equal(r.matchedRunId, null);
  assert.equal(r.state, state);
});

test('finishNext refuses a time that is not whole milliseconds', () => {
  for (const rawMs of [-1, 47.5, Number.NaN]) {
    assert.equal(/** @type {any} */ (finishNext(event(), { rawMs }, clock)).code, 'validation');
  }
  assert.equal(
    /** @type {any} */ (finishNext(event(), { rawMs: 1, splits: [0.5] }, clock)).code,
    'validation',
  );
});

test('finishRun finishes a queued run out of turn', () => {
  const r = ok(finishRun(event(), { runId: 13, rawMs: 48000 }, clock));
  assert.deepEqual([runOf(r.state, 13)?.status, runOf(r.state, 13)?.rawMs], ['F', 48000]);
  assert.equal(runOf(r.state, 12)?.status, 'Q');
});

test('finishRun can mark a queued car DNF without a time, but not finish it with nothing', () => {
  const r = ok(finishRun(event(), { runId: 13, penalty: 'dnf' }, clock));
  assert.deepEqual([runOf(r.state, 13)?.status, runOf(r.state, 13)?.penalty], ['F', 'dnf']);
  assert.equal(/** @type {any} */ (finishRun(event(), { runId: 13 }, clock)).code, 'validation');
});

test('finishRun edits a finished run and keeps when it finished', () => {
  const r = ok(finishRun(event(), { runId: 11, rawMs: 45500, penalty: 'rerun' }, clock));
  const run = runOf(r.state, 11);
  assert.deepEqual([run?.rawMs, run?.penalty, run?.finishedAt], [45500, 'rerun', 1000]);
});

test('finishRun with a cone total replaces the per-station counts', () => {
  const two = ok(finishRun(event(), { runId: 12, rawMs: 47000, cones: 2 }, clock));
  assert.deepEqual(runOf(two.state, 12)?.coneHits, [{ station: 0, cones: 2 }]);
  assert.equal(runOf(two.state, 12)?.cones, 2);
  const none = ok(finishRun(event(), { runId: 12, rawMs: 47000, cones: 0 }, clock));
  assert.deepEqual([runOf(none.state, 12)?.coneHits, runOf(none.state, 12)?.cones], [[], 0]);
  // Leaving cones out keeps what the cone counter said.
  const kept = ok(finishRun(event(), { runId: 12, rawMs: 47000 }, clock));
  assert.deepEqual(runOf(kept.state, 12)?.coneHits, [{ station: 3, cones: 1 }]);
});

test('finishRun refuses bad values and missing runs', () => {
  const bad = [{ rawMs: -5 }, { cones: -1 }, { cones: 1.5 }, { penalty: 'late' }];
  for (const edit of bad) {
    const r = finishRun(event(), /** @type {any} */ ({ runId: 11, ...edit }), clock);
    assert.equal(/** @type {any} */ (r).code, 'validation', JSON.stringify(edit));
  }
  assert.equal(
    /** @type {any} */ (finishRun(event(), { runId: 99, rawMs: 1 }, clock)).code,
    'not_found',
  );
});

test('quickChange edits finished runs only', () => {
  ok(quickChange(event(), { runId: 11, cones: 1 }, clock));
  assert.equal(
    /** @type {any} */ (quickChange(event(), { runId: 12, rawMs: 1 }, clock)).code,
    'conflict',
  );
  assert.equal(
    /** @type {any} */ (quickChange(event(), { runId: 99, rawMs: 1 }, clock)).code,
    'not_found',
  );
});

test('resetFinish puts the last finished run back at the front of the queue', () => {
  const finished = ok(finishNext(event(), { rawMs: 47000, splits: [1] }, clock)).state;
  const r = ok(resetFinish(finished));
  assert.equal(r.resetRunId, 12);
  const run = runOf(r.state, 12);
  assert.deepEqual(
    [run?.status, run?.rawMs, run?.splits, run?.finishedAt, run?.cones],
    ['Q', 0, [], null, 1],
  );
  assert.equal(ok(finishNext(r.state, { rawMs: 47100 }, clock)).matchedRunId, 12);
});

test('resetFinish undoes the latest finish, not the highest run number', () => {
  // Run 13 finished out of turn first, then run 12 got the next time.
  const outOfTurn = ok(finishRun(event(), { runId: 13, rawMs: 48000 }, { now: 5000 })).state;
  const both = ok(finishNext(outOfTurn, { rawMs: 47000 }, { now: 6000 })).state;
  const r = ok(resetFinish(both));
  assert.equal(r.resetRunId, 12);
  assert.deepEqual([runOf(r.state, 13)?.status, runOf(r.state, 13)?.rawMs], ['F', 48000]);
});

test('resetFinish moves an out-of-turn finish back to the front of the queue', () => {
  const outOfTurn = ok(finishRun(event(), { runId: 13, rawMs: 48000 }, clock)).state;
  const r = ok(resetFinish(outOfTurn));
  assert.equal(r.resetRunId, 13);
  assert.deepEqual([runOf(r.state, 13)?.runNumber, runOf(r.state, 12)?.runNumber], [2, 3]);
  assert.equal(ok(finishNext(r.state, { rawMs: 48100 }, clock)).matchedRunId, 13);
});

test('resetFinish is refused when the driver is already queued again', () => {
  const state = event();
  state.runs.push(aQueueRun(14, 1, 4, { status: 'Q' }));
  assert.equal(/** @type {any} */ (resetFinish(state)).code, 'conflict');
});

test('resetFinish with nothing finished is refused', () => {
  const state = { ...event(), runs: event().runs.slice(1) };
  assert.equal(/** @type {any} */ (resetFinish(state)).code, 'conflict');
});

test('finish operations do not change their input', () => {
  const state = event();
  const copy = structuredClone(state);
  finishNext(state, { rawMs: 1 }, clock);
  finishRun(state, { runId: 12, rawMs: 1, cones: 3 }, clock);
  quickChange(state, { runId: 11, rawMs: 1 }, clock);
  resetFinish(state);
  assert.deepEqual(state, copy);
});

test('leftCourse gives the queued run a DNF with no time and says where it was on course', () => {
  const r = ok(leftCourse(event(), { runId: 13 }, clock));
  assert.equal(r.courseIndex, 1);
  const run = runOf(r.state, 13);
  assert.deepEqual(
    [run?.status, run?.penalty, run?.rawMs, run?.finishedAt],
    ['F', 'dnf', 0, 99000],
  );
  assert.equal(runOf(r.state, 12)?.status, 'Q', 'the car in front is untouched');
});

test('leftCourse refuses a finished run and an unknown one', () => {
  assert.equal(/** @type {any} */ (leftCourse(event(), { runId: 11 }, clock)).code, 'conflict');
  assert.equal(/** @type {any} */ (leftCourse(event(), { runId: 99 }, clock)).code, 'not_found');
});

test('resetFinish skips runs that left the course', () => {
  const state = ok(leftCourse(event(), { runId: 12 }, { now: 100_000 })).state;
  const r = ok(resetFinish(state, { exclude: [12] }));
  assert.equal(r.resetRunId, 11);
  assert.equal(/** @type {any} */ (resetFinish(state, { exclude: [11, 12] })).code, 'conflict');
});
