// SPDX-License-Identifier: AGPL-3.0-only

// Shapes and helpers shared by the queue operations (phase-04b P4B.1). The operations are pure:
// each takes the event's `{ participants, runs }` and returns a new state, or a refusal. Rows an
// operation creates get temporary negative ids; the timing service inserts them and gets the real
// ids from the database (`diffState`).

/** @typedef {import('../scoring/types.js').Penalty} Penalty */

/**
 * @typedef {{ station: number, cones: number }} ConeHit  Station 0 = not given (basic mode).
 * @typedef {{
 *   id: number,
 *   participantId: number,
 *   runNumber: number,
 *   session: number,
 *   runGroupId: number | null,
 *   status: 'Q' | 'F',
 *   rawMs: number,
 *   cones: number,
 *   coneHits: ConeHit[],
 *   penalty: Penalty,
 *   splits: number[],
 *   finishedAt: number | null,
 * }} QueueRun
 * `cones` is always the sum of `coneHits`.
 * @typedef {{
 *   id: number,
 *   carNumber: string,
 *   firstName: string,
 *   lastName: string,
 *   className: string,
 *   runGroupId: number | null,
 *   isPlaceholder?: boolean,
 * }} QueueParticipant
 * @typedef {{ participants: QueueParticipant[], runs: QueueRun[] }} EventState
 * @typedef {'not_found' | 'conflict' | 'validation'} RefusalCode
 * @typedef {{ ok: false, code: RefusalCode, message: string }} Refusal
 */

/**
 * @param {RefusalCode} code
 * @param {string} message
 * @returns {Refusal}
 */
export const refuse = (code, message) => ({ ok: false, code, message });

/** @param {readonly QueueRun[]} runs */
export const byRunNumber = (runs) => [...runs].sort((a, b) => a.runNumber - b.runNumber);

/**
 * The queued runs in the order they'll run.
 * @param {readonly QueueRun[]} runs
 */
export const queuedRuns = (runs) => byRunNumber(runs.filter((r) => r.status === 'Q'));

/**
 * Run numbers back to 1, 2, 3… in their current order, so operations can place a run between two
 * others (n + 0.5) or leave a gap and let this close it. Unchanged runs keep their objects.
 * @param {readonly QueueRun[]} runs
 * @returns {QueueRun[]}
 */
export const renumber = (runs) =>
  byRunNumber(runs).map((r, i) => (r.runNumber === i + 1 ? r : { ...r, runNumber: i + 1 }));

/**
 * A temporary id for a new row: below every id in use and below 0.
 * @param {readonly { id: number }[]} rows
 */
export const tempId = (rows) => Math.min(0, ...rows.map((r) => r.id)) - 1;

/**
 * @param {readonly QueueRun[]} runs
 * @param {number} runId
 */
export const findRun = (runs, runId) => runs.find((r) => r.id === runId);

/**
 * Replaces one run by id.
 * @param {readonly QueueRun[]} runs
 * @param {QueueRun} run
 */
export const withRun = (runs, run) => runs.map((r) => (r.id === run.id ? run : r));

/** @param {readonly ConeHit[]} hits */
export const coneTotal = (hits) => hits.reduce((sum, h) => sum + h.cones, 0);

/** @param {unknown} ms */
export const isTime = (ms) => Number.isInteger(ms) && /** @type {number} */ (ms) >= 0;

/**
 * What the timing service must write after an operation: rows with temporary ids are inserts,
 * rows that are gone are deletes, rows that are no longer the same object (or equal) are updates.
 * @template {{ id: number }} T
 * @param {readonly T[]} before
 * @param {readonly T[]} after
 * @returns {{ inserted: T[], updated: T[], deleted: number[] }}
 */
export function diffRows(before, after) {
  const old = new Map(before.map((r) => [r.id, r]));
  const kept = new Set(after.map((r) => r.id));
  return {
    inserted: after.filter((r) => r.id < 0),
    updated: after.filter((r) => {
      const prev = old.get(r.id);
      return r.id > 0 && prev !== undefined && JSON.stringify(prev) !== JSON.stringify(r);
    }),
    deleted: before.filter((r) => !kept.has(r.id)).map((r) => r.id),
  };
}

/**
 * Both tables at once.
 * @param {EventState} before
 * @param {EventState} after
 */
export const diffState = (before, after) => ({
  participants: diffRows(before.participants, after.participants),
  runs: diffRows(before.runs, after.runs),
});
