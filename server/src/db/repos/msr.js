// SPDX-License-Identifier: AGPL-3.0-only

// MotorsportReg integration (phase-11 P11.1): each club's MSR login. The password is stored
// sealed (integrations/secretBox.js); this repo never sees it in the clear.

/**
 * @typedef {object} MsrLogin
 * @property {number} clubId
 * @property {string} username
 * @property {string} passwordSealed
 * @property {string} organizationId
 * @property {number} updatedAt
 */

/** @param {import('../sqlite.js').Db} db */
export function msrRepo(db) {
  return {
    /** @param {number} clubId @returns {MsrLogin | null} */
    get(clubId) {
      const row = db
        .prepare(
          `SELECT club_id, username, password_sealed, organization_id, updated_at
           FROM msr_clubs WHERE club_id = ?`,
        )
        .get(clubId);
      if (!row) return null;
      return {
        clubId: Number(row.club_id),
        username: String(row.username),
        passwordSealed: String(row.password_sealed),
        organizationId: String(row.organization_id),
        updatedAt: Number(row.updated_at),
      };
    },

    /**
     * Turns the integration on for a club, or changes its login.
     * @param {number} clubId
     * @param {{ username: string, passwordSealed: string, organizationId: string }} login
     */
    set(clubId, { username, passwordSealed, organizationId }) {
      db.prepare(
        `INSERT INTO msr_clubs (club_id, username, password_sealed, organization_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (club_id) DO UPDATE SET username = excluded.username,
           password_sealed = excluded.password_sealed,
           organization_id = excluded.organization_id, updated_at = excluded.updated_at`,
      ).run(clubId, username, passwordSealed, organizationId, db.clock());
    },

    /** Turns it off: the login is gone. @param {number} clubId @returns {boolean} */
    remove(clubId) {
      return Number(db.prepare('DELETE FROM msr_clubs WHERE club_id = ?').run(clubId).changes) > 0;
    },
  };
}
