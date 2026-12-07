// SPDX-License-Identifier: GPL-3.0-only
import { del, post, put } from './client.js';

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
