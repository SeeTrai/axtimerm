// SPDX-License-Identifier: AGPL-3.0-only

// The Car Queuer screen's logic (phase-04b P4B.4): matching what was typed to drivers, the
// insertion point and moving cars in the queue. Pure, so it is tested without a browser.

import { EVENTS } from '../../server/src/realtime/events.js';
import { byCarNumber } from './registration.js';

/**
 * A driver the car queuer can pick: the public entry from GET /events/:id/participants.
 * @typedef {object} QueuerEntry
 * @property {number} id
 * @property {string} carNumber
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} className
 * @property {number | null} runGroupId
 * @property {string} [carMake]
 * @property {string} [carModel]
 * @property {string} [carColor]
 * @property {boolean} [isPlaceholder]
 * @property {string} [entryCode]
 */

/**
 * A queued run as the `queue` stream sends it.
 * @typedef {object} QueueItem
 * @property {number} id
 * @property {number} participantId
 * @property {number} runNumber
 * @property {number} driverRunNumber
 * @property {number | null} runGroupId
 * @property {number} [cones] Cones already called in (the Cone Counter can call a car early).
 * @property {'' | 'dnf' | 'off' | 'rerun'} [penalty]
 * @property {{ id: number, carNumber: string, firstName: string, lastName: string, className: string, runGroupId: number | null }} driver
 */

/**
 * Where new cars go: `0` is the start line (front of the queue), a run id is "after that car",
 * and `null` is last in line. These are the API's `afterRunId` values (P4B.3), with `null` for
 * "leave it out".
 * @typedef {number | null} InsertAt
 */

/** Every incremental message of the `queue` stream (see REG_MESSAGES for why this matters). */
export const QUEUE_MESSAGES = [EVENTS.QUEUE_UPDATE];

/** Name search starts at this many letters, like rm's car queuer. */
export const MIN_NAME_LETTERS = 2;

/** At most this many cards are shown, so a phone stays quick with a big entry list. */
export const MAX_MATCHES = 12;

/**
 * Drivers who can be queued: not already in the queue and not an "UNKNOWN DRIVER" placeholder.
 * @param {readonly QueuerEntry[]} entries
 * @param {readonly QueueItem[]} queue
 * @returns {QueuerEntry[]}
 */
export function availableEntries(entries, queue) {
  const queued = new Set(queue.map((q) => q.participantId));
  return entries.filter((e) => !e.isPlaceholder && !queued.has(e.id));
}

/**
 * Typed text that starts with a digit is a car number; anything else is a name search.
 * @param {string} text
 * @returns {'number' | 'name'}
 */
export const modeOf = (text) => (/^\d/.test(text.trim()) ? 'number' : 'name');

/**
 * The drivers matching what was typed, best first, and the one to queue at once if there is one.
 *
 * A car number matches drivers whose number starts with it, exact numbers first. It auto-adds only
 * when exactly one driver's number starts with it and that number is exact: typing "1" with cars 1
 * and 12 both waiting shows both, so the queuer can go on to type 12.
 *
 * A name search (2+ letters) matches first name, last name, "first last", class or car number.
 * It never auto-adds.
 * @param {readonly QueuerEntry[]} entries
 * @param {readonly QueueItem[]} queue
 * @param {string} text
 * @returns {{ mode: 'number' | 'name', matches: QueuerEntry[], autoAdd: QueuerEntry | null }}
 */
export function matchesFor(entries, queue, text) {
  const q = text.trim().toLowerCase();
  const mode = modeOf(q);
  // byCarNumber only reads the fields a QueuerEntry has.
  const open = availableEntries(entries, queue).sort(
    /** @type {(a: QueuerEntry, b: QueuerEntry) => number} */ (
      /** @type {unknown} */ (byCarNumber)
    ),
  );
  if (mode === 'number') {
    if (!q) return { mode, matches: [], autoAdd: null };
    const exact = open.filter((e) => e.carNumber.toLowerCase() === q);
    const starts = open.filter(
      (e) => e.carNumber.toLowerCase() !== q && e.carNumber.toLowerCase().startsWith(q),
    );
    const matches = [...exact, ...starts];
    return {
      mode,
      matches: matches.slice(0, MAX_MATCHES),
      autoAdd: exact.length === 1 && starts.length === 0 ? exact[0] : null,
    };
  }
  if (q.length < MIN_NAME_LETTERS) return { mode, matches: [], autoAdd: null };
  const matches = open.filter((e) => {
    const first = e.firstName.toLowerCase();
    const last = e.lastName.toLowerCase();
    return (
      first.includes(q) ||
      last.includes(q) ||
      `${first} ${last}`.includes(q) ||
      e.className.toLowerCase().startsWith(q) ||
      e.carNumber.toLowerCase().startsWith(q)
    );
  });
  return { mode, matches: matches.slice(0, MAX_MATCHES), autoAdd: null };
}

/**
 * The places a new car can go, in queue order: the start line, after each car but the last, and
 * last in line (which is also "after the last car").
 * @param {readonly QueueItem[]} queue
 * @returns {{ at: InsertAt, label: string }[]}
 */
export function insertionOptions(queue) {
  return [
    { at: 0, label: 'Start line' },
    ...queue.slice(0, -1).map((q) => ({ at: q.id, label: `After #${q.driver.carNumber}` })),
    { at: null, label: 'Last in line' },
  ];
}

/**
 * The insertion point still makes sense after the queue changed: a car that left the queue (or is
 * now last) falls back to last in line. A car this screen just added (`pending`) may not be in the
 * live queue yet, because the HTTP answer can beat the stream update; it stays the anchor.
 * @param {readonly QueueItem[]} queue
 * @param {InsertAt} at
 * @param {ReadonlySet<number>} [pending] Run ids added here that the queue stream hasn't shown yet.
 * @returns {InsertAt}
 */
export function keepInsertion(queue, at, pending) {
  if (at === null || at === 0) return at;
  if (pending?.has(at) && !queue.some((q) => q.id === at)) return at;
  return insertionOptions(queue).some((o) => o.at === at) ? at : null;
}

/**
 * What's left to show after a car was queued: the queuer may already be typing the next car while
 * the add was on its way. What was submitted is taken off the front; anything else stays.
 * @param {string} current
 * @param {string} submitted
 * @returns {string}
 */
export function textAfterAdd(current, submitted) {
  if (submitted && current.startsWith(submitted)) return current.slice(submitted.length);
  return current;
}

/**
 * Moves the insertion point one place toward the start line (`-1`) or the end (`+1`); the arrow
 * keys and the ▲▼ buttons use this.
 * @param {readonly QueueItem[]} queue
 * @param {InsertAt} at
 * @param {-1 | 1} delta
 * @returns {InsertAt}
 */
export function moveInsertion(queue, at, delta) {
  const options = insertionOptions(queue);
  const index = options.findIndex((o) => o.at === keepInsertion(queue, at));
  const next = Math.min(options.length - 1, Math.max(0, index + delta));
  return options[next].at;
}

/**
 * Where the next car goes after one was added: right behind it, so cars typed one after another
 * keep their order. Last in line stays last in line.
 * @param {InsertAt} at
 * @param {number} addedRunId
 * @returns {InsertAt}
 */
export const insertionAfterAdd = (at, addedRunId) => (at === null ? null : addedRunId);

/**
 * The queue's run ids with one car moved up (`-1`, toward the start line) or down (`+1`), for
 * PUT /queue/order. `null` when it can't move (already first or last, or gone).
 * @param {readonly QueueItem[]} queue
 * @param {number} runId
 * @param {-1 | 1} delta
 * @returns {number[] | null}
 */
export function moveInQueue(queue, runId, delta) {
  const ids = queue.map((q) => q.id);
  const from = ids.indexOf(runId);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids;
}

/**
 * The queue order after dragging one car to a new place (UI redesign, step 2), or `null` if it
 * stays where it was.
 * @param {readonly { id: number }[]} queue
 * @param {number} runId
 * @param {number} toIndex Where the car ends up: 0 is the front.
 * @returns {number[] | null}
 */
export function moveToIndex(queue, runId, toIndex) {
  const ids = queue.map((q) => q.id);
  const from = ids.indexOf(runId);
  if (from < 0) return null;
  const to = Math.max(0, Math.min(ids.length - 1, toIndex));
  if (to === from) return null;
  ids.splice(from, 1);
  ids.splice(to, 0, runId);
  return ids;
}

/**
 * What a key press on a hardware keyboard means on this screen. Typing keys go to the search;
 * the rest are commands. `null` for keys the screen leaves alone (with Ctrl, Alt or Meta held, or
 * anything else), so shortcuts and Tab keep working.
 * @param {{ key: string, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }} event
 * @returns {{ type: 'type', char: string } | { type: 'backspace' | 'clear' | 'add' | 'up' | 'down' } | null}
 */
export function keyAction(event) {
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  const { key } = event;
  // `:`, `_` and `/` only for entry codes from a scanner set to another keyboard layout (#157).
  if (key.length === 1 && /[\p{L}\p{N} '\-:_/]/u.test(key)) return { type: 'type', char: key };
  switch (key) {
    case 'Backspace':
    case 'Delete':
      return { type: 'backspace' };
    case 'Escape':
      return { type: 'clear' };
    case 'Enter':
      return { type: 'add' };
    case 'ArrowUp':
    case 'ArrowLeft':
      return { type: 'up' };
    case 'ArrowDown':
    case 'ArrowRight':
      return { type: 'down' };
    default:
      return null;
  }
}
