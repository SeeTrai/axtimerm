// SPDX-License-Identifier: AGPL-3.0-only

/**
 * @typedef {object} AuditEntry
 * @property {number} id
 * @property {number} at Epoch ms.
 * @property {string | null} actor Username, 'worker:<role>' or 'system'.
 * @property {number | null} clubId
 * @property {number | null} eventId
 * @property {string} action Dotted name, for example 'run.time.change'.
 * @property {unknown} detail Whatever was recorded, or null.
 */

/**
 * Append-only log of who changed what, for disputes on event day.
 * @param {import('../sqlite.js').Db} db
 */
export function auditRepo(db) {
  return {
    /**
     * @param {object} entry
     * @param {string | null} [entry.actor]
     * @param {number | null} [entry.clubId]
     * @param {number | null} [entry.eventId]
     * @param {string} entry.action
     * @param {unknown} [entry.detail]
     * @returns {number} The new entry's id.
     */
    record({ actor = null, clubId = null, eventId = null, action, detail }) {
      const result = db
        .prepare(
          `INSERT INTO audit_log (at, actor, club_id, event_id, action, detail_json)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          db.clock(),
          actor,
          clubId,
          eventId,
          action,
          detail === undefined ? null : JSON.stringify(detail),
        );
      return Number(result.lastInsertRowid);
    },

    /**
     * Entries for one event, oldest first.
     * @param {number} eventId
     * @param {{ limit?: number, offset?: number }} [page]
     * @returns {{ items: AuditEntry[], total: number }}
     */
    listForEvent(eventId, { limit = 100, offset = 0 } = {}) {
      const rows = db
        .prepare(
          `SELECT id, at, actor, club_id, event_id, action, detail_json FROM audit_log
           WHERE event_id = ? ORDER BY at, id LIMIT ? OFFSET ?`,
        )
        .all(eventId, limit, offset);
      const count = db
        .prepare('SELECT COUNT(*) AS n FROM audit_log WHERE event_id = ?')
        .get(eventId);
      return { items: rows.map(toEntry), total: Number(count?.n ?? 0) };
    },

    /**
     * Drop a club's entries (only the demo club, which is removed whole with its history).
     * @param {number} clubId
     * @returns {number} Entries removed.
     */
    removeForClub(clubId) {
      return Number(db.prepare('DELETE FROM audit_log WHERE club_id = ?').run(clubId).changes);
    },
  };
}

/** @param {Record<string, any>} row */
function toEntry(row) {
  return {
    id: Number(row.id),
    at: Number(row.at),
    actor: row.actor ?? null,
    clubId: row.club_id ?? null,
    eventId: row.event_id ?? null,
    action: row.action,
    detail: row.detail_json == null ? null : JSON.parse(row.detail_json),
  };
}
