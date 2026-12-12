// SPDX-License-Identifier: AGPL-3.0-only
import { get, post } from './client.js';

/**
 * @typedef {object} Me
 * @property {{ id: number, username: string, displayName: string | null, email: string | null, mustChangePassword: boolean } | null} user
 * @property {string} [role]
 * @property {number | null} [clubId]
 * @property {number | null} [eventId]
 * @property {string[]} [permissions]
 * @property {string} [csrfToken]
 * @property {number} [sessionEndsInMs] Event role (PIN) sign-ins only: time left before it ends.
 * @property {boolean} [sessionEndsWithPin] The PIN stops working then (signing in again won't help).
 */

/** @returns {Promise<{ needsSetup: boolean }>} */
export const fetchSetupStatus = () => get('/setup/status');

/**
 * @param {{ club: { name: string, shortName: string }, admin: { username: string, password: string, displayName?: string, email?: string } }} body
 * @returns {Promise<{ me: Me, club: { id: number, name: string, shortName: string }, urls: string[] }>}
 */
export const runSetup = (body) => post('/setup', body);

/** @returns {Promise<Me>} */
export const fetchMe = () => get('/auth/me');

/**
 * @param {{ username: string, password: string, clubShort?: string }} body
 * @returns {Promise<Me>}
 */
export const login = (body) => post('/auth/login', body);

/** @returns {Promise<null>} */
export const logout = () => post('/auth/logout');

/**
 * @param {{ currentPassword: string, newPassword: string }} body
 * @returns {Promise<Me>}
 */
export const changePassword = (body) => post('/auth/password', body);
