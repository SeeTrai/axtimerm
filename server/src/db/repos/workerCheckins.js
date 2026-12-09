// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Who works which station, per session and run group (phase-03 P3.7). `checkedIn` is false while
 * someone is only assigned (from the driver check-in sheet) and true once they report.
 * @typedef {object} WorkerCheckin
 * @property {number} id
 * @property {number} eventId
 * @property {number | null} participantId
 * @property {string} name Copied from the entry, so the record reads well after edits.
 * @property {string} station
 * @property {number} session
 * @property {number | null} runGroupId
 * @property {boolean} checkedIn
 * @property {number} at
 */

const COLUMNS = 'id, event_id, participant_id, name, station, session, run_group_id, kind, at';

/** @param {import('../sqlite.js').Db} db */
export function workerCheckinsRepo(db) {
  return {
    /** @param {number} eventId @returns {WorkerCheckin[]} */
    listByEvent(eventId) {
      return db
        .prepare(`SELECT ${COLUMNS} FROM worker_checkins WHERE event_id = ? ORDER BY id`)
        .all(eventId)
        .map(toCheckin);
    },

    /** @param {number} id @returns {WorkerCheckin | null} */
    getById(id) {
      const row = db.prepare(`SELECT ${COLUMNS} FROM worker_checkins WHERE id = ?`).get(id);
      return row ? toCheckin(row) : null;
    },

    /**
     * The entry's check-in for a session and run group, if any (one station at a time).
     * @param {number} participantId
     * @param {number} session
     * @param {number | null} runGroupId
     * @returns {WorkerCheckin | null}
     */
    findFor(participantId, session, runGroupId) {
      const row = db
        .prepare(
          `SELECT ${COLUMNS} FROM worker_checkins
           WHERE participant_id = ? AND session = ? AND run_group_id IS ?`,
        )
        .get(participantId, session, runGroupId);
      return row ? toCheckin(row) : null;
    },

    /**
     * @param {Omit<WorkerCheckin, 'id' | 'at'>} c
     * @returns {WorkerCheckin}
     */
    insert(c) {
      const row = db
        .prepare(
          `INSERT INTO worker_checkins (event_id, participant_id, name, station, session,
             run_group_id, kind, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${COLUMNS}`,
        )
        .get(
          c.eventId,
          c.participantId,
          c.name,
          c.station,
          c.session,
          c.runGroupId,
          c.checkedIn ? 'checked_in' : 'assigned',
          db.clock(),
        );
      return toCheckin(/** @type {Record<string, unknown>} */ (row));
    },

    /** @param {number} id @param {boolean} checkedIn @returns {WorkerCheckin | null} */
    setCheckedIn(id, checkedIn) {
      db.prepare('UPDATE worker_checkins SET kind = ?, at = ? WHERE id = ?').run(
        checkedIn ? 'checked_in' : 'assigned',
        db.clock(),
        id,
      );
      return this.getById(id);
    },

    /** @param {number} id @returns {boolean} */
    remove(id) {
      return db.prepare('DELETE FROM worker_checkins WHERE id = ?').run(id).changes > 0;
    },
  };
}

/** @param {Record<string, unknown>} row @returns {WorkerCheckin} */
function toCheckin(row) {
  return {
    id: Number(row.id),
    eventId: Number(row.event_id),
    participantId: row.participant_id == null ? null : Number(row.participant_id),
    name: String(row.name),
    station: String(row.station),
    session: Number(row.session),
    runGroupId: row.run_group_id == null ? null : Number(row.run_group_id),
    checkedIn: row.kind === 'checked_in',
    at: Number(row.at),
  };
}
