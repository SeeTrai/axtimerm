// SPDX-License-Identifier: AGPL-3.0-only

/**
 * @typedef {object} SessionRow
 * @property {string} id SHA-256 of the cookie token.
 * @property {number | null} userId
 * @property {number | null} workerPinId
 * @property {number | null} clubId
 * @property {number | null} eventId
 * @property {string} role
 * @property {number} createdAt
 * @property {number} expiresAt
 * @property {number} lastSeenAt
 */

/** @param {import('../sqlite.js').Db} db */
export function sessionsRepo(db) {
  return {
    /** @param {Omit<SessionRow, 'createdAt' | 'lastSeenAt'> & { userAgent?: string | null }} s */
    insert(s) {
      const now = db.clock();
      db.prepare(
        `INSERT INTO sessions (id, user_id, worker_pin_id, club_id, event_id, role, created_at,
           expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        s.id,
        s.userId,
        s.workerPinId,
        s.clubId,
        s.eventId,
        s.role,
        now,
        s.expiresAt,
        now,
        s.userAgent ?? null,
      );
    },

    /** @param {string} id @returns {SessionRow | null} */
    get(id) {
      const row = db
        .prepare(
          `SELECT id, user_id, worker_pin_id, club_id, event_id, role, created_at, expires_at,
             last_seen_at FROM sessions WHERE id = ?`,
        )
        .get(id);
      if (!row) return null;
      const num = (/** @type {unknown} */ v) => (v == null ? null : Number(v));
      return {
        id: String(row.id),
        userId: num(row.user_id),
        workerPinId: num(row.worker_pin_id),
        clubId: num(row.club_id),
        eventId: num(row.event_id),
        role: String(row.role),
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
        lastSeenAt: Number(row.last_seen_at),
      };
    },

    /** @param {string} id @param {number} lastSeenAt @param {number} expiresAt */
    touch(id, lastSeenAt, expiresAt) {
      db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(
        lastSeenAt,
        expiresAt,
        id,
      );
    },

    /** @param {string} id */
    remove(id) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    },

    /** @param {number} userId @returns {number} Sessions removed. */
    removeForUser(userId) {
      return Number(db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId).changes);
    },

    /**
     * End every session scoped to an event (the event was deleted, P3.7).
     * @param {number} eventId
     * @returns {number} Sessions removed.
     */
    removeForEvent(eventId) {
      return Number(db.prepare('DELETE FROM sessions WHERE event_id = ?').run(eventId).changes);
    },

    /**
     * End every session logged in with an event worker PIN (the PIN was changed or removed).
     * @param {number} pinId
     * @returns {number} Sessions removed.
     */
    removeForWorkerPin(pinId) {
      return Number(db.prepare('DELETE FROM sessions WHERE worker_pin_id = ?').run(pinId).changes);
    },

    /**
     * @param {number} userId
     * @param {string} keepId Session to keep (the one making the request).
     * @returns {number} Sessions removed.
     */
    removeForUserExcept(userId, keepId) {
      return Number(
        db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(userId, keepId)
          .changes,
      );
    },

    /**
     * End every session in a club, user and worker sessions alike (the club was removed).
     * @param {number} clubId
     * @returns {number} Sessions removed.
     */
    removeForClub(clubId) {
      return Number(db.prepare('DELETE FROM sessions WHERE club_id = ?').run(clubId).changes);
    },

    /**
     * Remove ended sessions, including worker sessions past their sign-in limit whose stored end
     * is later (saved before the limit existed).
     * @param {number} now
     * @param {{ workerTtlMs: number, timeKeeperTtlMs: number }} limits
     * @returns {number} Sessions removed.
     */
    removeExpired(now, { workerTtlMs, timeKeeperTtlMs }) {
      return Number(
        db
          .prepare(
            `DELETE FROM sessions WHERE expires_at <= ? OR (worker_pin_id IS NOT NULL AND
               created_at + CASE role WHEN 'time_keeper' THEN ? ELSE ? END <= ?)`,
          )
          .run(now, timeKeeperTtlMs, workerTtlMs, now).changes,
      );
    },
  };
}
