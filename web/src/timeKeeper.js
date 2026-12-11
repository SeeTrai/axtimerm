// SPDX-License-Identifier: AGPL-3.0-only

// The Time Keeper console's logic (phase-04b P4B.5): typing and showing times, keeping the live
// run list in order, and the edit dialog's keys. Pure, so it is tested without a browser.

import { EVENTS } from '../../server/src/realtime/events.js';

/**
 * A finished run as the `runs` stream sends it (no driver; the page looks that up).
 * @typedef {object} RunItem
 * @property {number} id
 * @property {number} participantId
 * @property {number} runNumber
 * @property {number} driverRunNumber
 * @property {'Q' | 'F'} status
 * @property {number} rawMs
 * @property {number} cones
 * @property {'' | 'dnf' | 'off' | 'rerun'} penalty
 * @property {number} totalMs
 * @property {number | null} finishedAt
 */

/** @typedef {'' | 'dnf' | 'off' | 'rerun'} Penalty */

/** Every incremental message of the streams this page joins (see REG_MESSAGES for why). */
export const RUNS_MESSAGES = [EVENTS.RUNS_UPSERT, EVENTS.RUNS_REMOVE];
export const RESULTS_MESSAGES = [EVENTS.RESULTS_UPDATE];

/**
 * Each driver's counted runs, from `results:init` (every driver whole) or a `results:update`,
 * which sends a driver already on the board only the fields that changed: a driver whose place
 * moved but whose runs didn't keeps the count held.
 * @param {ReadonlyMap<number, number>} base
 * @param {readonly { id: number, countedRuns?: number }[]} items
 * @returns {Map<number, number>}
 */
export function countedRunsOf(base, items) {
  const next = new Map(base);
  for (const item of items) {
    if (item.countedRuns !== undefined) next.set(item.id, item.countedRuns);
    else if (!next.has(item.id)) next.set(item.id, 0);
  }
  return next;
}
export const CHRONO_MESSAGES = [EVENTS.CHRONO_STATE];

/** The longest time the API takes (a typo guard, as in api/schemas/timing.js). */
export const MAX_MS = 10 * 60 * 1000;

/** How many finished runs the console shows until "Show all runs". */
export const RECENT_RUNS = 20;

/** @type {Readonly<Record<Penalty, string>>} */
export const PENALTY_LABELS = Object.freeze({
  '': 'None',
  dnf: 'DNF',
  off: 'Off course',
  rerun: 'Rerun',
});

/**
 * A typed time in whole milliseconds, or null when it isn't one. Takes seconds with up to three
 * decimals ("45.123", "45.1", "45") or minutes and seconds ("1:02.5"). Parsed as text, never as
 * a float, so 45.123 is exactly 45123 ms (AGENTS.md §2.3).
 * @param {string} text
 * @returns {number | null}
 */
export function parseTime(text) {
  const m = /^(?:(\d{1,2}):)?(\d{1,3})(?:\.(\d{0,3}))?$/.exec(text.trim());
  if (!m) return null;
  const minutes = m[1] === undefined ? 0 : Number(m[1]);
  const seconds = Number(m[2]);
  if (m[1] !== undefined && seconds >= 60) return null;
  const ms = Number((m[3] ?? '').padEnd(3, '0'));
  const total = (minutes * 60 + seconds) * 1000 + ms;
  return total > 0 && total <= MAX_MS ? total : null;
}

/**
 * A time for display: seconds with three decimals, and minutes past a minute ("1:02.500").
 * @param {number} ms
 * @returns {string}
 */
export function formatMs(ms) {
  const whole = Math.floor(ms / 1000);
  const frac = String(ms % 1000).padStart(3, '0');
  if (whole < 60) return `${whole}.${frac}`;
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${frac}`;
}

/**
 * Newest first: by finish time, then run number (a run finished out of turn sorts where it
 * finished).
 * @param {RunItem} a
 * @param {RunItem} b
 */
const newestFirst = (a, b) =>
  (b.finishedAt ?? 0) - (a.finishedAt ?? 0) || b.runNumber - a.runNumber;

/**
 * @param {readonly RunItem[]} list
 * @param {readonly RunItem[]} items Runs that changed (`runs:upsert`).
 * @returns {RunItem[]} A new list, newest first.
 */
export function upsertRuns(list, items) {
  const changed = new Set(items.map((r) => r.id));
  return [...list.filter((r) => !changed.has(r.id)), ...items].sort(newestFirst);
}

/**
 * @param {readonly RunItem[]} list
 * @param {readonly number[]} ids Runs gone from the finished list (`runs:remove`).
 * @returns {RunItem[]}
 */
export function removeRuns(list, ids) {
  const gone = new Set(ids);
  return list.filter((r) => !gone.has(r.id));
}

/** @param {readonly RunItem[]} list @returns {RunItem[]} */
export const sortRuns = (list) => [...list].sort(newestFirst);

/**
 * What a key does in the edit-run dialog. The time box takes digits, `.` and `:`; letters are
 * commands, so they work wherever the focus is in the dialog. `null` leaves the key alone.
 * @param {{ key: string, shiftKey?: boolean, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }} event
 * @returns {{ type: 'cone', delta: 1 | -1 } | { type: 'penalty', penalty: Penalty } | { type: 'save' } | null}
 */
export function editKeyAction(event) {
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  switch (event.key) {
    case 'c':
      return { type: 'cone', delta: 1 };
    case 'C':
      return { type: 'cone', delta: -1 };
    case 'd':
    case 'D':
      return { type: 'penalty', penalty: 'dnf' };
    case 'o':
    case 'O':
      return { type: 'penalty', penalty: 'off' };
    case 'r':
    case 'R':
      return { type: 'penalty', penalty: 'rerun' };
    case 'n':
    case 'N':
      return { type: 'penalty', penalty: '' };
    case 'Enter':
      return { type: 'save' };
    default:
      return null;
  }
}

/**
 * The edit to send for a run (PATCH /runs/:id), or an error to show. A queued car finished out of
 * turn needs a time or a penalty; a finished run sends only what changed.
 * @param {{ status: 'Q' | 'F', rawMs: number, cones: number, penalty: Penalty }} run
 * @param {{ time: string, cones: number, penalty: Penalty }} form
 * @returns {{ ok: true, body: { rawMs?: number, cones?: number, penalty?: Penalty } } | { ok: false, message: string }}
 */
export function editBody(run, form) {
  /** @type {{ rawMs?: number, cones?: number, penalty?: Penalty }} */
  const body = {};
  if (form.time.trim() !== '') {
    const ms = parseTime(form.time);
    if (ms === null) return { ok: false, message: 'Type the time in seconds, like 45.123' };
    if (run.status === 'Q' || ms !== run.rawMs) body.rawMs = ms;
  }
  if (form.cones !== run.cones) body.cones = form.cones;
  if (form.penalty !== run.penalty) body.penalty = form.penalty;
  // Finishing a queued car with a penalty it already has (a DNF called in before the finish)
  // still has to send it: the penalty is what finishes the car.
  if (run.status === 'Q' && body.rawMs === undefined && form.penalty) body.penalty = form.penalty;
  if (run.status === 'Q' && body.rawMs === undefined && !body.penalty) {
    return { ok: false, message: 'Type a time or choose a penalty to finish this car' };
  }
  if (Object.keys(body).length === 0) return { ok: false, message: 'Nothing changed' };
  return { ok: true, body };
}

/**
 * The change for a one-key fix on a finished run (UI redesign, step 2): a cone more or less as a
 * cone call delta (keeps each station's count), or a DNF or rerun edit that a second press takes
 * back off. `null` when nothing would change (no cones to take off).
 * @param {{ cones: number, penalty: Penalty }} run
 * @param {QuickFix} fix
 * @returns {{ delta: 1 | -1 } | { penalty: Penalty } | null}
 */
export function quickFix(run, fix) {
  switch (fix) {
    case 'coneUp':
      return run.cones >= 99 ? null : { delta: 1 };
    case 'coneDown':
      return run.cones <= 0 ? null : { delta: -1 };
    case 'dnf':
      return { penalty: run.penalty === 'dnf' ? '' : 'dnf' };
    case 'rerun':
      return { penalty: run.penalty === 'rerun' ? '' : 'rerun' };
    case 'off':
      return { penalty: run.penalty === 'off' ? '' : 'off' };
    default:
      return null;
  }
}

/** @typedef {'coneUp' | 'coneDown' | 'dnf' | 'rerun' | 'off'} QuickFix */

/**
 * The toast for a result changed with one tap (a row's Rerun or DNF, the last finish, the run's
 * options), and the edit its Undo sends: one tap next to the cone buttons is easy to hit by
 * mistake, and a DNF or rerun changes the results everyone sees.
 * @param {{ runNumber: number, penalty: Penalty }} run The run before the change.
 * @param {Penalty} next
 * @returns {{ message: string, undo: { penalty: Penalty } }}
 */
export function resultChange(run, next) {
  const message = next
    ? `Run ${run.runNumber}: ${PENALTY_LABELS[next]}`
    : `Run ${run.runNumber}: ${PENALTY_LABELS[run.penalty]} taken off`;
  return { message, undo: { penalty: run.penalty } };
}
