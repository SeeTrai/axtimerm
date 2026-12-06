// SPDX-License-Identifier: GPL-3.0-only

// Event entries. P3.1 needs only the links to members; registration (P3.3) adds the rest.

/** @param {import('../sqlite.js').Db} db */
export function participantsRepo(db) {
  return {
    /**
     * Add an entry with the basic fields. Registration (P3.3) fills in the rest.
     * @param {{ eventId: number, memberId?: number | null, firstName: string, lastName: string, carNumber: string, className: string }} entry
     * @returns {number} The new id.
     */
    create({ eventId, memberId = null, firstName, lastName, carNumber, className }) {
      const now = db.clock();
      return Number(
        db
          .prepare(
            `INSERT INTO participants (event_id, member_id, first_name, last_name, car_number,
               class_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(eventId, memberId, firstName, lastName, carNumber, className, now, now)
          .lastInsertRowid,
      );
    },

    /** @param {number} eventId @returns {number} */
    countByEvent(eventId) {
      return Number(
        db.prepare('SELECT COUNT(*) AS n FROM participants WHERE event_id = ?').get(eventId)?.n ??
          0,
      );
    },

    /**
     * The event home counters.
     * @param {number} eventId
     * @returns {{ registered: number, checkedIn: number, teched: number, paid: number }}
     */
    countsByEvent(eventId) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS registered, COALESCE(SUM(checked_in), 0) AS checked_in,
             COALESCE(SUM(teched), 0) AS teched, COALESCE(SUM(paid), 0) AS paid
           FROM participants WHERE event_id = ?`,
        )
        .get(eventId);
      return {
        registered: Number(row?.registered ?? 0),
        checkedIn: Number(row?.checked_in ?? 0),
        teched: Number(row?.teched ?? 0),
        paid: Number(row?.paid ?? 0),
      };
    },

    /** How many event entries a member has. @param {number} memberId @returns {number} */
    countByMember(memberId) {
      return Number(
        db.prepare('SELECT COUNT(*) AS n FROM participants WHERE member_id = ?').get(memberId)?.n ??
          0,
      );
    },

    /**
     * Move event entries from some members to another (member merge).
     * @param {readonly number[]} fromIds
     * @param {number} toId
     * @returns {number} Entries moved.
     */
    repointMember(fromIds, toId) {
      if (fromIds.length === 0) return 0;
      const { changes } = db
        .prepare(
          `UPDATE participants SET member_id = ?, updated_at = ?
           WHERE member_id IN (${fromIds.map(() => '?').join(', ')})`,
        )
        .run(toId, db.clock(), ...fromIds);
      return Number(changes);
    },
  };
}
