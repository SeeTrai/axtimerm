// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, post, put } from './client.js';

/**
 * A club's MotorsportReg integration (phase-11 P11.1). Never holds the password.
 * @typedef {object} MsrStatus
 * @property {boolean} on
 * @property {string} username
 * @property {string} organizationId
 * @property {boolean} passwordReadable False after a restore on another computer.
 * @property {string} keyProblem Why RM can't use its key for saved passwords, or ''.
 */

/**
 * @typedef {object} MsrEvent
 * @property {string} id
 * @property {string} name
 * @property {string} start
 * @property {string} end
 * @property {string} venue
 * @property {string} type
 * @property {boolean} upcoming
 */

/**
 * `enabled` is false while the integration is paused (until it is checked against MSR's current
 * API); then every other MSR call answers 503.
 * @param {number} clubId
 * @returns {Promise<{ msr: MsrStatus, enabled: boolean }>}
 */
export const getMsr = (clubId) => get(`/clubs/${clubId}/msr`);

/**
 * @param {number} clubId
 * @param {{ username: string, password: string | null, organizationId: string }} login A null
 *   password keeps the saved one.
 * @returns {Promise<{ msr: MsrStatus }>}
 */
export const saveMsr = (clubId, login) => put(`/clubs/${clubId}/msr`, login);

/** @param {number} clubId @returns {Promise<{ msr: MsrStatus }>} */
export const turnOffMsr = (clubId) => del(`/clubs/${clubId}/msr`);

/**
 * @param {number} clubId
 * @returns {Promise<{ ok: true, events: number, next: MsrEvent | null } | { ok: false, message: string }>}
 */
export const testMsr = (clubId) => post(`/clubs/${clubId}/msr/test`, {});

/**
 * Whether the registration import offers MotorsportReg (P11.2). `enabled` is false while the
 * integration is paused; the page then shows the card greyed out.
 * @param {number} eventId
 * @returns {Promise<{ on: boolean, enabled: boolean }>}
 */
export const getEventMsr = (eventId) => get(`/events/${eventId}/msr`);

/** @param {number} eventId @returns {Promise<{ events: MsrEvent[] }>} */
export const listMsrEvents = (eventId) => get(`/events/${eventId}/msr/events`);

/**
 * An MSR event's entries as a registration file for the import preview.
 * @param {number} eventId
 * @param {string} msrEventId
 * @returns {Promise<{ csv: string, entries: number, notComing: number }>}
 */
export const fetchMsrEntries = (eventId, msrEventId) =>
  post(`/events/${eventId}/msr/entries`, { msrEventId });

/**
 * Whether the member import offers MotorsportReg (P11.3). `enabled` is false while the
 * integration is paused; the page then shows the card greyed out.
 * @param {number} clubId
 * @returns {Promise<{ on: boolean, enabled: boolean }>}
 */
export const getClubMsrAvailable = (clubId) => get(`/clubs/${clubId}/msr/available`);

/**
 * The organization's members as a member import file.
 * @param {number} clubId
 * @returns {Promise<{ csv: string, members: number }>}
 */
export const fetchMsrMembers = (clubId) => post(`/clubs/${clubId}/msr/members`, {});
