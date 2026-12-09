// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, patch, post } from './client.js';

/**
 * @typedef {object} WorkerPin
 * @property {string} role
 * @property {string} roleName
 * @property {number} expiresAt
 * @property {string} [pin] Only in the answer that made it.
 */

/**
 * @typedef {object} WorkerCheckin
 * @property {number} id
 * @property {number} eventId
 * @property {number | null} participantId
 * @property {string} name
 * @property {string} station
 * @property {number} session
 * @property {number | null} runGroupId
 * @property {boolean} checkedIn
 * @property {number} at
 */

/**
 * @param {number} eventId
 * @returns {Promise<{ roles: { role: string, roleName: string }[], items: WorkerPin[], lanUrls: string[] }>}
 */
export const listPins = (eventId) => get(`/events/${eventId}/worker-pins`);

/**
 * @param {number} eventId
 * @param {{ roles: string[], expiresAt?: number }} body
 * @returns {Promise<{ items: Required<WorkerPin>[] }>}
 */
export const makePins = (eventId, body) => post(`/events/${eventId}/worker-pins`, body);

/** @param {number} eventId @param {string} role @returns {Promise<null>} */
export const removePin = (eventId, role) => del(`/events/${eventId}/worker-pins/${role}`);

/**
 * Roles with a working PIN, for the login page (public).
 * @param {number} eventId
 * @returns {Promise<{ items: { role: string, roleName: string }[] }>}
 */
export const workerRoles = (eventId) => get(`/events/${eventId}/worker-roles`);

/**
 * @param {number} eventId
 * @param {{ role: string, pin: string }} body
 * @returns {Promise<import('./auth.js').Me>}
 */
export const workerLogin = (eventId, body) => post(`/events/${eventId}/worker-login`, body);

/**
 * @param {number} eventId
 * @returns {Promise<{ stations: string[], items: WorkerCheckin[] }>}
 */
export const listWorkerCheckins = (eventId) => get(`/events/${eventId}/worker-checkins`);

/**
 * @param {number} eventId
 * @param {{ participantId: number, station: string, session: number, runGroupId: number | null, checkedIn?: boolean }} body
 * @returns {Promise<{ checkin: WorkerCheckin, seq: number }>}
 */
export const addWorkerCheckin = (eventId, body) => post(`/events/${eventId}/worker-checkins`, body);

/**
 * @param {number} id
 * @param {boolean} checkedIn
 * @returns {Promise<{ checkin: WorkerCheckin, seq: number }>}
 */
export const setWorkerCheckedIn = (id, checkedIn) => patch(`/worker-checkins/${id}`, { checkedIn });

/** @param {number} id @returns {Promise<{ id: number, seq: number }>} */
export const removeWorkerCheckin = (id) => del(`/worker-checkins/${id}`);
