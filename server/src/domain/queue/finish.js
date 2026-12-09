// SPDX-License-Identifier: AGPL-3.0-only

// Finishing runs and editing their times (phase-04b P4B.1; rm `timerFinish`, `finishQueue`,
// `runQuickChange`, `resetFinish`).

import { isTime, queuedRuns, refuse, renumber, withRun } from './state.js';

/** @typedef {import('./state.js').EventState} EventState */
/** @typedef {import('./state.js').QueueRun} QueueRun */
/** @typedef {import('./state.js').Refusal} Refusal */
/** @typedef {import('../scoring/types.js').Penalty} Penalty */

const PENALTIES = new Set(['', 'dnf', 'off', 'rerun']);

/** @param {unknown} p */
export const isPenalty = (p) => typeof p === 'string' && PENALTIES.has(p);

/** @param {unknown} n */
const isCount = (n) => Number.isInteger(n) && /** @type {number} */ (n) >= 0;

/**
 * Gives a time from the timer (or manual timer) to the next car: the lowest-numbered queued run.
 * With nothing queued the state is unchanged and `matchedRunId` is null, so the service can keep
 * the time as an unmatched timer event and warn the Time Keeper.
 * @param {EventState} state
 * @param {{ rawMs: number, splits?: readonly number[] }} args
 * @param {{ now: number }} clock
 * @returns {{ ok: true, state: EventState, matchedRunId: number | null } | Refusal}
 */
export function finishNext(state, { rawMs, splits = [] }, { now }) {
  if (!isTime(rawMs)) return refuse('validation', 'A time must be whole milliseconds, 0 or more.');
  if (!splits.every(isTime)) return refuse('validation', 'Split times must be whole milliseconds.');
  const [next] = queuedRuns(state.runs);
  if (!next) return { ok: true, state, matchedRunId: null };
  /** @type {QueueRun} */
  const run = { ...next, status: 'F', rawMs, splits: [...splits], finishedAt: now };
  return {
    ok: true,
    state: { participants: state.participants, runs: withRun(state.runs, run) },
    matchedRunId: run.id,
  };
}

/**
 * Checks and applies a Time Keeper edit to one run.
 * @param {QueueRun} run
 * @param {{ rawMs?: number, cones?: number, penalty?: Penalty }} edit
 * @param {number} now
 * @returns {QueueRun | Refusal}
 */
function applyEdit(run, { rawMs, cones, penalty }, now) {
  if (rawMs !== undefined && !isTime(rawMs)) {
    return refuse('validation', 'A time must be whole milliseconds, 0 or more.');
  }
  if (cones !== undefined && !isCount(cones)) {
    return refuse('validation', 'Cones must be a whole number, 0 or more.');
  }
  if (penalty !== undefined && !isPenalty(penalty)) {
    return refuse('validation', 'Penalty must be empty, dnf, off or rerun.');
  }
  if (run.status === 'Q' && rawMs === undefined && !penalty) {
    return refuse('validation', 'A queued run needs a time or a penalty to finish.');
  }
  return {
    ...run,
    status: 'F',
    rawMs: rawMs ?? run.rawMs,
    // A total typed by the Time Keeper replaces the per-station counts: stations are unknown.
    ...(cones === undefined ? {} : { cones, coneHits: cones === 0 ? [] : [{ station: 0, cones }] }),
    penalty: penalty ?? run.penalty,
    finishedAt: run.status === 'F' ? run.finishedAt : now,
  };
}

/**
 * The Time Keeper enters or edits one run, queued or finished. A queued run finishes out of turn,
 * which is how a car that went early gets its time.
 * @param {EventState} state
 * @param {{ runId: number, rawMs?: number, cones?: number, penalty?: Penalty }} args
 * @param {{ now: number }} clock
 * @returns {{ ok: true, state: EventState } | Refusal}
 */
export function finishRun(state, { runId, ...edit }, { now }) {
  const run = state.runs.find((r) => r.id === runId);
  if (!run) return refuse('not_found', 'That run no longer exists.');
  const changed = applyEdit(run, edit, now);
  if ('ok' in changed) return changed;
  return {
    ok: true,
    state: { participants: state.participants, runs: withRun(state.runs, changed) },
  };
}

/**
 * A car on course left without finishing (Time Keeper "Left course"): a DNF. Its queued run
 * finishes with a DNF and no time, and the result says where it was in the queue, which is also
 * its place among the cars on course: the service takes that start off course so the next finish
 * pairs with the car behind it. rm had no way to do this: every later finish took the wrong start
 * until the course was cleared (rm-findings §2).
 * @param {EventState} state
 * @param {{ runId: number }} args
 * @param {{ now: number }} clock
 * @returns {{ ok: true, state: EventState, runId: number, courseIndex: number } | Refusal}
 */
export function leftCourse(state, { runId }, { now }) {
  const queued = queuedRuns(state.runs);
  const courseIndex = queued.findIndex((r) => r.id === runId);
  if (courseIndex === -1) {
    return state.runs.some((r) => r.id === runId)
      ? refuse('conflict', 'That run has already finished.')
      : refuse('not_found', 'That run no longer exists.');
  }
  /** @type {QueueRun} */
  const run = { ...queued[courseIndex], status: 'F', penalty: 'dnf', finishedAt: now };
  return {
    ok: true,
    state: { participants: state.participants, runs: withRun(state.runs, run) },
    runId,
    courseIndex,
  };
}

/**
 * Edits a finished run only: the quick-change box on the run list, which must never finish a car
 * that is still waiting.
 * @param {EventState} state
 * @param {{ runId: number, rawMs?: number, cones?: number, penalty?: Penalty }} args
 * @param {{ now: number }} clock
 * @returns {{ ok: true, state: EventState } | Refusal}
 */
export function quickChange(state, args, clock) {
  const run = state.runs.find((r) => r.id === args.runId);
  if (!run) return refuse('not_found', 'That run no longer exists.');
  if (run.status !== 'F') return refuse('conflict', 'That car has not run yet.');
  return finishRun(state, args, clock);
}

/**
 * Undoes the last finish: the run that finished most recently (by finish time, then run number)
 * goes back to the front of the queue, so it is the next car again, with its time and splits
 * cleared. Cones and penalty stay, as in rm, because the cone counter may already have called them.
 * Refused when that driver is already queued again, since a driver can be in the queue once.
 * Runs that left the course (`exclude`, Time Keeper "Left course") are never picked: they never
 * crossed the finish, so undoing the last finish must not bring one back in place of the car that
 * did.
 * @param {EventState} state
 * @param {{ exclude?: readonly number[] }} [args]
 * @returns {{ ok: true, state: EventState, resetRunId: number } | Refusal}
 */
export function resetFinish(state, { exclude = [] } = {}) {
  const skip = new Set(exclude);
  const finished = state.runs.filter((r) => r.status === 'F' && !skip.has(r.id));
  // Not simply the highest run number: a car can finish out of turn (finishRun).
  const last = finished.reduce(
    (/** @type {QueueRun | undefined} */ best, r) =>
      !best ||
      (r.finishedAt ?? 0) > (best.finishedAt ?? 0) ||
      ((r.finishedAt ?? 0) === (best.finishedAt ?? 0) && r.runNumber > best.runNumber)
        ? r
        : best,
    undefined,
  );
  if (!last) return refuse('conflict', 'No run has finished yet.');
  if (state.runs.some((r) => r.status === 'Q' && r.participantId === last.participantId)) {
    return refuse(
      'conflict',
      'That driver is already in the queue again; remove that entry first.',
    );
  }
  const [first] = queuedRuns(state.runs);
  /** @type {QueueRun} */
  const run = {
    ...last,
    status: 'Q',
    rawMs: 0,
    splits: [],
    finishedAt: null,
    runNumber: first && first.runNumber < last.runNumber ? first.runNumber - 0.5 : last.runNumber,
  };
  return {
    ok: true,
    state: { participants: state.participants, runs: renumber(withRun(state.runs, run)) },
    resetRunId: run.id,
  };
}
