// SPDX-License-Identifier: AGPL-3.0-only

// Fixing mistakes after the fact (phase-04b P4B.1; rm `deleteRunKeepTimes`, `changeTimeMoveUp`,
// `runSwapDriver`, `deleteRun`).

import { byRunNumber, isTime, refuse, renumber } from './state.js';

/** @typedef {import('./state.js').EventState} EventState */
/** @typedef {import('./state.js').QueueRun} QueueRun */
/** @typedef {import('./state.js').Refusal} Refusal */
/** @typedef {Pick<QueueRun, 'rawMs' | 'splits' | 'finishedAt'>} Timing */

/** @param {QueueRun} run @returns {Timing} */
const timingOf = (run) => ({ rawMs: run.rawMs, splits: run.splits, finishedAt: run.finishedAt });

/**
 * Hands each time to the next run, starting from `carry` at `from` in run order: every finished
 * run takes the time before it and passes its own on, and the first queued run takes the last time
 * and finishes, which ends the shift. Cones and penalties stay where they are: cone counters call
 * them by car, not by time.
 * @param {readonly QueueRun[]} ordered Runs sorted by run number.
 * @param {number} from Index of the first run to receive a time.
 * @param {Timing} carry
 * @returns {QueueRun[]}
 */
function shiftTimes(ordered, from, carry) {
  const out = [...ordered];
  let time = carry;
  for (let i = from; i < out.length; i++) {
    const run = out[i];
    if (run.status === 'Q') {
      out[i] = { ...run, ...time, status: 'F' };
      break;
    }
    const own = timingOf(run);
    out[i] = { ...run, ...time };
    time = own;
  }
  return out;
}

/**
 * Removes a run that never happened (a car queued twice, or one that didn't go) and keeps the times:
 * the deleted run's time belongs to the car after it, and so on down the line. A queued run is
 * simply removed. Unlike rm, the delete also happens when no run comes after it (rm-findings §2).
 * @param {EventState} state
 * @param {{ runId: number }} args
 * @returns {{ ok: true, state: EventState } | Refusal}
 */
export function deleteRunKeepTimes(state, { runId }) {
  const ordered = byRunNumber(state.runs);
  const index = ordered.findIndex((r) => r.id === runId);
  if (index < 0) return refuse('not_found', 'That run no longer exists.');
  const target = ordered[index];
  const rest = ordered.filter((r) => r !== target);
  const shifted = target.status === 'F' ? shiftTimes(rest, index, timingOf(target)) : rest;
  return { ok: true, state: { participants: state.participants, runs: renumber(shifted) } };
}

/**
 * Puts the right time on a run whose time went to the wrong car and moves every later time down
 * one run; the last finished time goes to the next queued car. On a queued run this just finishes
 * it. Run numbers don't change.
 * @param {EventState} state
 * @param {{ runId: number, rawMs: number }} args
 * @param {{ now: number }} clock
 * @returns {{ ok: true, state: EventState } | Refusal}
 */
export function changeTimeMoveUp(state, { runId, rawMs }, { now }) {
  if (!isTime(rawMs)) return refuse('validation', 'A time must be whole milliseconds, 0 or more.');
  const ordered = byRunNumber(state.runs);
  const index = ordered.findIndex((r) => r.id === runId);
  if (index < 0) return refuse('not_found', 'That run no longer exists.');
  const runs = shiftTimes(ordered, index, { rawMs, splits: [], finishedAt: now });
  return { ok: true, state: { participants: state.participants, runs } };
}

/**
 * Moves a run to another driver (the wrong car number was queued, or a placeholder is found).
 * The run takes the new driver's run group; scoring then uses their class and PAX index.
 * @param {EventState} state
 * @param {{ runId: number, participantId: number }} args
 * @returns {{ ok: true, state: EventState } | Refusal}
 */
export function swapDriver(state, { runId, participantId }) {
  const run = state.runs.find((r) => r.id === runId);
  if (!run) return refuse('not_found', 'That run no longer exists.');
  const driver = state.participants.find((p) => p.id === participantId);
  if (!driver) return refuse('not_found', 'That driver is not registered for this event.');
  if (run.participantId === participantId) return { ok: true, state };
  if (
    run.status === 'Q' &&
    state.runs.some((r) => r.status === 'Q' && r.participantId === participantId)
  ) {
    return refuse('conflict', `Car ${driver.carNumber} is already in the queue.`);
  }
  /** @type {QueueRun} */
  const swapped = { ...run, participantId, runGroupId: driver.runGroupId };
  return {
    ok: true,
    state: {
      participants: state.participants,
      runs: state.runs.map((r) => (r === run ? swapped : r)),
    },
  };
}

/**
 * Deletes a finished run outright (time and all) and closes the gap in run numbers. Queued runs
 * leave through `queueRemove`.
 * @param {EventState} state
 * @param {{ runId: number }} args
 * @returns {{ ok: true, state: EventState } | Refusal}
 */
export function deleteRun(state, { runId }) {
  const run = state.runs.find((r) => r.id === runId);
  if (!run) return refuse('not_found', 'That run no longer exists.');
  if (run.status !== 'F')
    return refuse('conflict', 'That car has not run yet; take it out of the queue.');
  return {
    ok: true,
    state: {
      participants: state.participants,
      runs: renumber(state.runs.filter((r) => r !== run)),
    },
  };
}
