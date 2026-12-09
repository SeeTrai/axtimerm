// SPDX-License-Identifier: AGPL-3.0-only

// The run pages (phase-04b P4B.8; replaces rm's runs, run, times, eventtimes, audit and
// audit_report): the public run list and run detail, the raw times log and the audit log.

import { PENALTY_LABELS } from './timeKeeper.js';

/**
 * A run as the API and the runs stream send it (the fields these pages use).
 * @typedef {import('./timeKeeper.js').RunItem & { runGroupId: number | null, paxMs: number, splits: number[], coneHits: { station: number, cones: number }[], rankOverall: number, rankClass: number, rankPax: number }} ListRun
 */
/** @typedef {{ id: number, carNumber: string, firstName: string, lastName: string, className: string, runGroupId: number | null }} Entry */

/**
 * Runs that match the filters. `text` matches the start of a car number, any part of a name, or a
 * class exactly; an empty filter matches everything.
 * @template {ListRun} R
 * @param {readonly R[]} runs
 * @param {ReadonlyMap<number, Entry>} entries
 * @param {{ text?: string, runGroupId?: number | null, className?: string }} filters
 * @returns {R[]}
 */
export function filterRuns(runs, entries, { text = '', runGroupId = null, className = '' }) {
  const q = text.trim().toLowerCase();
  return runs.filter((r) => {
    const e = entries.get(r.participantId);
    if (runGroupId !== null && r.runGroupId !== runGroupId) return false;
    if (className && e?.className !== className) return false;
    if (!q) return true;
    if (!e) return false;
    return (
      e.carNumber.toLowerCase().startsWith(q) ||
      `${e.firstName} ${e.lastName}`.toLowerCase().includes(q) ||
      e.className.toLowerCase() === q
    );
  });
}

/**
 * The result column of a run list: the penalty, else the cones as "+2", else nothing.
 * @param {{ penalty: import('./timeKeeper.js').Penalty, cones: number }} run
 */
export const resultText = (run) =>
  run.penalty ? PENALTY_LABELS[run.penalty] : run.cones > 0 ? `+${run.cones}` : '';

/** @type {Readonly<Record<string, string>>} */
export const TIMER_KINDS = Object.freeze({
  start: 'Start',
  finish: 'Finish',
  split: 'Split',
  reset_start: 'Reset start',
  reset_finish: 'Reset finish',
  remove_start: 'Left course',
  clear: 'Clear course',
});

/** @type {Readonly<Record<string, string>>} */
export const TIMER_SOURCES = Object.freeze({
  hardware: 'Timer',
  manual: 'Manual timer',
  replay: 'Replay',
  keeper: 'Time Keeper',
  import: 'RM 2 import',
});

/** @type {Readonly<Record<string, string>>} */
const AUDIT_ACTIONS = {
  'timing.queueAdd': 'Queued a car',
  'timing.queueAddUnknown': 'Queued an unknown car',
  'timing.queueReorder': 'Reordered the queue',
  'timing.queueRemove': 'Took a car out of the queue',
  'timing.finishNext': 'Finish time',
  'timing.finishRun': 'Edited a run',
  'timing.setCones': 'Cone call',
  'timing.resetFinish': 'Reset finish',
  'timing.leftCourse': 'A car left the course (DNF)',
  'timing.reset_start': 'Reset start',
  'timing.clear': 'Cleared the course',
  'timing.swapDriver': 'Swapped the driver',
  'timing.changeTimeMoveUp': 'Changed a time and moved times up',
  'timing.deleteRun': 'Deleted a run',
  'timing.deleteRunKeepTimes': 'Removed a driver, kept the times',
  'timing.recalc': 'Recalculated the event',
  'event.create': 'Created the event',
  'event.update': 'Changed event settings',
  'event.session': 'Changed the session',
  'event.live': 'Made the event live',
  'event.live.end': 'Ended live',
  'participant.create': 'Registered a driver',
  'participant.update': 'Changed a driver',
  'participant.delete': 'Removed a driver',
  'participant.import': 'Imported drivers',
};

/** @param {string} action A dotted audit action; unknown ones are shown as they are. */
export const auditLabel = (action) => AUDIT_ACTIONS[action] ?? action;

/**
 * Pages for an oldest-first list read newest page first: the offset of page `n` (0 = newest).
 * @param {number} total
 * @param {number} pageSize
 * @param {number} n
 */
export function pageOffset(total, pageSize, n) {
  return Math.max(0, total - pageSize * (n + 1));
}
