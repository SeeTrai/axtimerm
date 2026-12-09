// SPDX-License-Identifier: AGPL-3.0-only
import { get, patch, post } from './client.js';

/** @typedef {{ id: number, name: string, shortName: string }} ClubSummary */

/** @returns {Promise<{ items: ClubSummary[] }>} */
export const listClubs = () => get('/clubs');

/**
 * @typedef {object} Club
 * @property {number} id
 * @property {string} name
 * @property {string} shortName
 * @property {boolean} uniqueNumberPerClass
 * @property {number} defaultConePenaltyMs
 * @property {string[]} [workerStations] The stations in use (settings page only).
 */

/** @typedef {{ name?: string, shortName?: string, defaultConePenaltyMs?: number, uniqueNumberPerClass?: boolean, workerStations?: string[] }} ClubChanges */

/** @param {number} id @returns {Promise<{ club: Club }>} */
export const getClub = (id) => get(`/clubs/${id}`);

/** @param {ClubChanges} body @returns {Promise<{ club: Club }>} */
export const createClub = (body) => post('/clubs', body);

/** @param {number} id @param {ClubChanges} changes @returns {Promise<{ club: Club }>} */
export const updateClub = (id, changes) => patch(`/clubs/${id}`, changes);
