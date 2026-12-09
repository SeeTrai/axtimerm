// SPDX-License-Identifier: AGPL-3.0-only

/**
 * @typedef {object} WorkerPin
 * @property {number} id
 * @property {number} eventId
 * @property {string} role
 * @property {number} expiresAt
 */

/** @param {import('../sqlite.js').Db} db */
export function workerPinsRepo(db) {
  return {
    /** @param {number} eventId @returns {WorkerPin[]} */
    list(eventId) {
      return db
        .prepare(
          'SELECT id, event_id, role, expires_at FROM event_worker_pins WHERE event_id = ? ORDER BY id',
        )
        .all(eventId)
        .map(toPin);
    },

    /** @param {number} id @returns {WorkerPin | null} */
    getById(id) {
      const row = db
        .prepare('SELECT id, event_id, role, expires_at FROM event_worker_pins WHERE id = ?')
        .get(id);
      return row ? toPin(row) : null;
    },

    /**
     * The PIN record for a role, with its hash (only for checking a login).
     * @param {number} eventId
     * @param {string} role
     * @returns {(WorkerPin & { pinHash: string }) | null}
     */
    getForLogin(eventId, role) {
      const row = db
        .prepare(
          `SELECT id, event_id, role, expires_at, pin_hash FROM event_worker_pins
           WHERE event_id = ? AND role = ?`,
        )
        .get(eventId, role);
      return row ? { ...toPin(row), pinHash: String(row.pin_hash) } : null;
    },

    /**
     * Set a role's PIN, replacing any earlier one (the record keeps its id).
     * @param {{ eventId: number, role: string, pinHash: string, expiresAt: number }} pin
     * @returns {WorkerPin}
     */
    put({ eventId, role, pinHash, expiresAt }) {
      const row = db
        .prepare(
          `INSERT INTO event_worker_pins (event_id, role, pin_hash, expires_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (event_id, role) DO UPDATE SET pin_hash = excluded.pin_hash,
             expires_at = excluded.expires_at
           RETURNING id, event_id, role, expires_at`,
        )
        .get(eventId, role, pinHash, expiresAt);
      return toPin(/** @type {Record<string, unknown>} */ (row));
    },

    /** @param {number} id @returns {boolean} */
    remove(id) {
      return db.prepare('DELETE FROM event_worker_pins WHERE id = ?').run(id).changes > 0;
    },
  };
}

/** @param {Record<string, unknown>} row @returns {WorkerPin} */
function toPin(row) {
  return {
    id: Number(row.id),
    eventId: Number(row.event_id),
    role: String(row.role),
    expiresAt: Number(row.expires_at),
  };
}
