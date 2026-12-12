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
 * @property {number} [sessionEndsInMs] Event role (PIN) sign-ins only: time left before it ends,
 *   so the screen can warn first. Relative, so a phone whose clock is off still warns on time.
 * @property {boolean} [sessionEndsWithPin] The PIN stops working then, so signing in again won't
 *   help (a new PIN will).
 */

/**
 * The `/auth/me` shape, also returned by login and setup.
 * @param {import('../auth/middleware.js').Auth | null} auth
 * @param {number} [now] Needed for a worker session's time left.
 * @returns {Me}
 */
export function meFor(auth, now) {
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
    // User sessions slide while used, so only worker sessions have an end worth showing.
    ...(auth.session.workerPinId != null &&
      now !== undefined && {
        sessionEndsInMs: Math.max(0, auth.session.expiresAt - now),
        sessionEndsWithPin: auth.session.endsWithPin === true,
      }),
  };
}
