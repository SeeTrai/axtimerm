// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, patch, post, put } from './client.js';

// The timing API (phase-04b P4B.3). Writes answer with what the operation did; the live streams
// (queue, runs, results) bring the new state to every screen, this one included.

/**
 * Where a new car goes: 0 = the start line, a run id = after that car, left out = last in line.
 * @typedef {{ afterRunId?: number }} InsertAt
 */

/**
 * @param {number} eventId
 * @param {({ participantId: number } | { carNumber: string } | { unknown: true }) & InsertAt} body
 * @returns {Promise<{ ok: true, runId: number, participantId?: number }>}
 */
export const queueAdd = (eventId, body) => post(`/events/${eventId}/queue`, body);

/**
 * @param {number} eventId
 * @param {number[]} runIds Every queued run, in the new order.
 * @param {number[]} fromRunIds The order this screen saw; if another screen changed it since, the
 *   server answers 409 and the live queue shows the new order.
 * @returns {Promise<{ ok: true }>}
 */
export const queueOrder = (eventId, runIds, fromRunIds) =>
  put(`/events/${eventId}/queue/order`, { runIds, fromRunIds });

/**
 * @param {number} runId
 * @returns {Promise<{ ok: true }>}
 */
export const queueRemove = (runId) => del(`/runs/${runId}/queue`);

/** @typedef {import('../timeKeeper.js').Penalty} Penalty */
/** @typedef {import('../timeKeeper.js').RunItem} RunItem */

/**
 * Finished (or queued) runs, oldest first, for "Show all runs".
 * @param {number} eventId
 * @param {{ status?: 'Q' | 'F', limit?: number, offset?: number }} [query]
 * @returns {Promise<{ items: RunItem[], total: number }>}
 */
export const listRuns = (eventId, { status, limit = 1000, offset = 0 } = {}) =>
  get(
    `/events/${eventId}/runs?${new URLSearchParams({
      ...(status ? { status } : {}),
      limit: String(limit),
      offset: String(offset),
    })}`,
  );

/**
 * One run, for the run detail page (public).
 * @param {number} runId
 * @returns {Promise<{ run: import('../runPages.js').ListRun & { eventId: number } }>}
 */
export const getRun = (runId) => get(`/runs/${runId}`);

/**
 * @typedef {object} TimerEvent
 * @property {number} id
 * @property {'hardware' | 'manual' | 'replay' | 'keeper' | 'import'} source
 * @property {'start' | 'finish' | 'split' | 'reset_start' | 'reset_finish' | 'remove_start' | 'clear'} kind
 * @property {number | null} rawMs
 * @property {string | null} stamp
 * @property {number | null} runId
 * @property {number} at
 */

/**
 * Every time the timer, the manual timer or the Time Keeper sent (the raw times log).
 * @param {number} eventId
 * @returns {Promise<{ items: TimerEvent[] }>}
 */
export const listTimerEvents = (eventId) => get(`/events/${eventId}/timer-events`);

/**
 * @typedef {{ id: number, at: number, actor: string | null, action: string, detail: unknown }} AuditEntry
 */

/**
 * The event's audit log, oldest first.
 * @param {number} eventId
 * @param {{ limit: number, offset: number }} page
 * @returns {Promise<{ items: AuditEntry[], total: number }>}
 */
export const listAudit = (eventId, { limit, offset }) =>
  get(
    `/events/${eventId}/audit?${new URLSearchParams({ limit: String(limit), offset: String(offset) })}`,
  );

/**
 * The Time Keeper's edit; on a queued car it finishes that car out of turn.
 * @param {number} runId
 * @param {{ rawMs?: number, cones?: number, penalty?: Penalty }} body
 * @returns {Promise<{ ok: true }>}
 */
export const editRun = (runId, body) => patch(`/runs/${runId}`, body);

/**
 * Delete a run for good, or (keepTimes) take the driver out and hand each later time down.
 * @param {number} runId
 * @param {{ keepTimes?: boolean }} [options]
 * @returns {Promise<{ ok: true }>}
 */
export const deleteRun = (runId, { keepTimes = false } = {}) =>
  del(`/runs/${runId}${keepTimes ? '?keepTimes=1' : ''}`);

/**
 * @param {number} runId
 * @param {number} participantId The driver the run really belongs to.
 * @returns {Promise<{ ok: true }>}
 */
export const swapDriver = (runId, participantId) =>
  post(`/runs/${runId}/swap-driver`, { participantId });

/**
 * The timer missed a time: give this run the right time and move the later times up a run.
 * @param {number} runId
 * @param {number} rawMs
 * @returns {Promise<{ ok: true }>}
 */
export const changeTimeMoveUp = (runId, rawMs) =>
  post(`/runs/${runId}/change-time-move-up`, { rawMs });

/**
 * The manual timer's Start: one more car on course. `stamp` is this device's clock reading.
 * @param {number} eventId
 * @param {string} stamp
 * @returns {Promise<{ ok: true }>}
 */
export const start = (eventId, stamp) => post(`/events/${eventId}/start`, { stamp });

/**
 * A finish for the oldest car on course; without `rawMs` the server times it from its start.
 * `matchedRunId` is null when no car was queued (the time is kept as a raw time).
 * @param {number} eventId
 * @param {import('../manualTimer.js').FinishBody} body
 * @returns {Promise<{ ok: true, matchedRunId: number | null, warning?: string }>}
 */
export const finish = (eventId, body) => post(`/events/${eventId}/finish`, body);

/** @param {number} eventId @returns {Promise<{ ok: true, resetRunId: number }>} */
export const resetFinish = (eventId) => post(`/events/${eventId}/reset-finish`, {});

/** @param {number} eventId @returns {Promise<{ ok: true }>} */
export const resetStart = (eventId) => post(`/events/${eventId}/reset-start`, {});

/** @param {number} eventId @returns {Promise<{ ok: true }>} */
export const clearCourse = (eventId) => post(`/events/${eventId}/clear-course`, {});

/**
 * A car on course drove off without finishing: its run gets a DNF and its start comes off course.
 * @param {number} runId
 * @returns {Promise<{ ok: true, runId: number, courseIndex: number }>}
 */
export const leftCourse = (runId) => post(`/runs/${runId}/left-course`, {});

/** @param {number} eventId @returns {Promise<{ ok: true }>} */
export const recalc = (eventId) => post(`/events/${eventId}/recalc`, {});

/**
 * A cone call: one station's count (replacing what that station had) with an optional penalty,
 * or a basic ±1.
 * @param {number} runId
 * @param {{ station: number, cones: number, penalty?: Penalty } | { delta: 1 | -1 }} body
 * @returns {Promise<{ ok: true }>}
 */
export const setCones = (runId, body) => put(`/runs/${runId}/cones`, body);
