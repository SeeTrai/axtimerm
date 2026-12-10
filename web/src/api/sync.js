// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, post, put } from './client.js';

/**
 * An event's live sync (phase-10 P10.3).
 * @typedef {object} EventSync
 * @property {'off' | 'paused' | 'no_key' | 'up_to_date' | 'waiting' | 'offline' | 'error'} status
 * @property {boolean} published
 * @property {boolean} enabled
 * @property {number} pending Changes waiting to go.
 * @property {boolean} needsFull The whole event goes next.
 * @property {string | null} liveUrl The event's page on the live server.
 * @property {number | null} lastSentAt
 * @property {string | null} error
 */

/** @param {number} eventId @returns {Promise<{ sync: EventSync }>} */
export const getEventSync = (eventId) => get(`/events/${eventId}/sync`);

/**
 * @param {number} eventId
 * @param {'publish' | 'pause' | 'resync'} action
 * @returns {Promise<{ sync: EventSync }>}
 */
export const setEventSync = (eventId, action) => post(`/events/${eventId}/sync`, { action });

/**
 * A link to live.axti.me under way (P10.7a): a pairing RM started, or a connect code typed in.
 * @typedef {object} LiveLink
 * @property {'pairing' | 'code'} kind
 * @property {string} code
 * @property {string | null} url The page on live.axti.me that approves a pairing.
 * @property {'waiting' | 'review' | 'expired' | 'cancelled' | 'refused'} status
 * @property {string | null} message
 * @property {boolean} offline
 * @property {number | null} expiresAt
 * @property {number} startedAt
 */

/**
 * A club's connection to live.axti.me. The key itself is never sent to the browser.
 * @typedef {object} ClubSync
 * @property {boolean} enabled False when live.axti.me is turned off on this computer.
 * @property {boolean} hasKey
 * @property {string} server
 * @property {{ name: string, url: string } | null} club The club on live the key belongs to.
 * @property {{ name: string } | null} install This computer, as live lists it.
 * @property {LiveLink | null} link
 * @property {boolean} prompt Whether the club home asks to put the results online.
 */

/** @param {number} clubId @returns {Promise<ClubSync>} */
export const getClubSync = (clubId) => get(`/clubs/${clubId}/sync`);

/**
 * @param {number} clubId
 * @param {string | null} key
 * @returns {Promise<ClubSync>}
 */
export const setClubKey = (clubId, key) => put(`/clubs/${clubId}/sync`, { key });

/** Starts a pairing. @param {number} clubId @returns {Promise<ClubSync>} */
export const startLink = (clubId) => post(`/clubs/${clubId}/sync/link`, {});

/** @param {number} clubId @param {string} code @returns {Promise<ClubSync>} */
export const sendConnectCode = (clubId, code) => post(`/clubs/${clubId}/sync/link/code`, { code });

/** @param {number} clubId @returns {Promise<ClubSync>} */
export const cancelLink = (clubId) => del(`/clubs/${clubId}/sync/link`);

/** @param {number} clubId @returns {Promise<ClubSync & { toldLive: boolean }>} */
export const disconnect = (clubId) => post(`/clubs/${clubId}/sync/disconnect`, {});

/** "Don't ask again" on the club home. @param {number} clubId @param {boolean} hidden @returns {Promise<ClubSync>} */
export const setLivePrompt = (clubId, hidden) => put(`/clubs/${clubId}/sync/prompt`, { hidden });

/**
 * @param {number} clubId
 * @returns {Promise<{ ok: true, club: { name: string, slug: string, url: string } } | { ok: false, message: string }>}
 */
export const testClubKey = (clubId) => post(`/clubs/${clubId}/sync/test`, {});
