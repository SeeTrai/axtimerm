// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, patch, post } from './client.js';

/**
 * @typedef {object} User
 * @property {number} id
 * @property {number | null} clubId
 * @property {string} username
 * @property {string | null} displayName
 * @property {string | null} email
 * @property {string} role
 * @property {boolean} mustChangePassword
 * @property {boolean} disabled
 */

/** @param {number} clubId @returns {Promise<{ items: User[] }>} */
export const listUsers = (clubId) => get(`/clubs/${clubId}/users`);

/**
 * @param {number} clubId
 * @param {{ username: string, role: string, displayName?: string, email?: string, password?: string, mustChangePassword?: boolean }} body
 * @returns {Promise<{ user: User, temporaryPassword?: string }>}
 */
export const createUser = (clubId, body) => post(`/clubs/${clubId}/users`, body);

/**
 * @param {number} id
 * @param {{ role?: string, displayName?: string, email?: string, disabled?: boolean }} changes
 * @returns {Promise<{ user: User }>}
 */
export const updateUser = (id, changes) => patch(`/users/${id}`, changes);

/** @param {number} id @returns {Promise<{ temporaryPassword: string }>} */
export const resetPassword = (id) => post(`/users/${id}/reset-password`);

/** @param {number} id @returns {Promise<null>} */
export const deleteUser = (id) => del(`/users/${id}`);
