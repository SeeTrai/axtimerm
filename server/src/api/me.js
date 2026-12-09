// SPDX-License-Identifier: AGPL-3.0-only
import { permissionsForRole } from '../auth/permissions.js';
import { csrfTokenFor } from '../auth/sessions.js';

/**
 * @typedef {object} Me
 * @property {{ id: number, username: string, displayName: string | null, email: string | null, mustChangePassword: boolean } | null} user
 * @property {string} [role]
 * @property {number | null} [clubId]
 * @property {number | null} [eventId]
 * @property {string[]} [permissions]
 * @property {string} [csrfToken]
 */

/**
 * The `/auth/me` shape, also returned by login and setup.
 * @param {import('../auth/middleware.js').Auth | null} auth
 * @returns {Me}
 */
export function meFor(auth) {
  if (!auth) return { user: null };
  const { user } = auth;
  return {
    user: user && {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      email: user.email,
      mustChangePassword: user.mustChangePassword,
    },
    role: auth.role,
    clubId: auth.clubId,
    eventId: auth.eventId,
    permissions: permissionsForRole(auth.role),
    csrfToken: csrfTokenFor(auth.session.id),
  };
}
