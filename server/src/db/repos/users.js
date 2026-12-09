// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A user as the rest of the server sees it. The password hash is only returned by
 * `getCredentials`, so it can't leak through an API response by accident.
 * @typedef {object} User
 * @property {number} id
 * @property {number | null} clubId Null for the system owner.
 * @property {string} username
 * @property {string | null} displayName
 * @property {string | null} email
 * @property {string} role
 * @property {boolean} mustChangePassword
 * @property {boolean} disabled
 * @property {number} createdAt
 * @property {number} updatedAt
 */

const COLUMNS = `id, club_id, username, display_name, email, role, must_change_password, disabled,
  created_at, updated_at`;

/** @param {import('../sqlite.js').Db} db */
export function usersRepo(db) {
  return {
    /**
     * @param {object} user
     * @param {number | null} user.clubId
     * @param {string} user.username
     * @param {string | null} user.passwordHash
     * @param {string} user.role
     * @param {string | null} [user.displayName]
     * @param {string | null} [user.email]
     * @param {boolean} [user.mustChangePassword]
     * @returns {User}
     */
    create({
      clubId,
      username,
      passwordHash,
      role,
      displayName = null,
      email = null,
      mustChangePassword = false,
    }) {
      const now = db.clock();
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO users (club_id, username, display_name, email, password_hash, role,
             must_change_password, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          clubId,
          username,
          displayName,
          email,
          passwordHash,
          role,
          mustChangePassword ? 1 : 0,
          now,
          now,
        );
      return /** @type {User} */ (this.getById(Number(lastInsertRowid)));
    },

    /** @param {number} id @returns {User | null} */
    getById(id) {
      return toUser(db.prepare(`SELECT ${COLUMNS} FROM users WHERE id = ?`).get(id));
    },

    /**
     * Find a user by username (case-insensitive) in a club, or among owners when `clubId` is null.
     * @param {number | null} clubId
     * @param {string} username
     * @returns {User | null}
     */
    findByUsername(clubId, username) {
      const row =
        clubId === null
          ? db
              .prepare(`SELECT ${COLUMNS} FROM users WHERE club_id IS NULL AND username = ?`)
              .get(username)
          : db
              .prepare(`SELECT ${COLUMNS} FROM users WHERE club_id = ? AND username = ?`)
              .get(clubId, username);
      return toUser(row);
    },

    /**
     * Every user with this username, owners first. Login uses it when no club is given.
     * @param {string} username
     * @returns {User[]}
     */
    listByUsername(username) {
      return db
        .prepare(`SELECT ${COLUMNS} FROM users WHERE username = ? ORDER BY club_id IS NOT NULL, id`)
        .all(username)
        .map((row) => /** @type {User} */ (toUser(row)));
    },

    /** @param {number} clubId @returns {User[]} Sorted by username. */
    listForClub(clubId) {
      return db
        .prepare(`SELECT ${COLUMNS} FROM users WHERE club_id = ? ORDER BY username, id`)
        .all(clubId)
        .map((row) => /** @type {User} */ (toUser(row)));
    },

    /** @param {number} id @returns {string | null} The stored password hash. */
    getPasswordHash(id) {
      const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(id);
      return row?.password_hash == null ? null : String(row.password_hash);
    },

    /**
     * @param {number} id
     * @param {string} passwordHash
     * @param {{ mustChangePassword?: boolean }} [options]
     */
    setPasswordHash(id, passwordHash, { mustChangePassword = false } = {}) {
      db.prepare(
        'UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE id = ?',
      ).run(passwordHash, mustChangePassword ? 1 : 0, db.clock(), id);
    },

    /**
     * Change the editable fields. Fields left undefined keep their value.
     * @param {number} id
     * @param {{ role?: string, displayName?: string | null, email?: string | null, disabled?: boolean }} changes
     * @returns {User | null}
     */
    update(id, { role, displayName, email, disabled }) {
      db.prepare(
        `UPDATE users SET
           role = COALESCE(?, role),
           display_name = CASE WHEN ? THEN ? ELSE display_name END,
           email = CASE WHEN ? THEN ? ELSE email END,
           disabled = COALESCE(?, disabled),
           updated_at = ?
         WHERE id = ?`,
      ).run(
        role ?? null,
        displayName === undefined ? 0 : 1,
        displayName ?? null,
        email === undefined ? 0 : 1,
        email ?? null,
        disabled === undefined ? null : disabled ? 1 : 0,
        db.clock(),
        id,
      );
      return this.getById(id);
    },

    /** @param {number} id @returns {boolean} Whether a row was deleted. */
    remove(id) {
      return Number(db.prepare('DELETE FROM users WHERE id = ?').run(id).changes) > 0;
    },

    /**
     * Enabled users with this role in a club, for the last-Club-Admin rule.
     * @param {number} clubId
     * @param {string} role
     * @returns {number}
     */
    countActiveWithRole(clubId, role) {
      const row = db
        .prepare('SELECT COUNT(*) AS n FROM users WHERE club_id = ? AND role = ? AND disabled = 0')
        .get(clubId, role);
      return Number(row?.n ?? 0);
    },

    /** @returns {number} Users of any kind. Zero means the install needs setup. */
    count() {
      return Number(db.prepare('SELECT COUNT(*) AS n FROM users').get()?.n ?? 0);
    },
  };
}

/** @param {Record<string, any> | undefined} row @returns {User | null} */
function toUser(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    clubId: row.club_id == null ? null : Number(row.club_id),
    username: row.username,
    displayName: row.display_name ?? null,
    email: row.email ?? null,
    role: row.role,
    mustChangePassword: Boolean(row.must_change_password),
    disabled: Boolean(row.disabled),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}
