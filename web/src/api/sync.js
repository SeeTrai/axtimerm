// SPDX-License-Identifier: AGPL-3.0-only
import { get, post, put } from './client.js';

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

/** @param {number} clubId @returns {Promise<{ hasKey: boolean, server: string }>} */
export const getClubSync = (clubId) => get(`/clubs/${clubId}/sync`);

/**
 * @param {number} clubId
 * @param {string | null} key
 * @returns {Promise<{ hasKey: boolean, server: string }>}
 */
export const setClubKey = (clubId, key) => put(`/clubs/${clubId}/sync`, { key });

/**
 * @param {number} clubId
 * @returns {Promise<{ ok: true, club: { name: string, slug: string, url: string } } | { ok: false, message: string }>}
 */
export const testClubKey = (clubId) => post(`/clubs/${clubId}/sync/test`, {});
