// SPDX-License-Identifier: AGPL-3.0-only

// Links between RM 3 rows and the RM 2.x records they were imported from (phase-09 P9.2). Every
// imported row keeps its Mongo id in `legacy_id`, so importing the same backup again updates
// those rows instead of adding copies. The other repos create and update the rows themselves.

/**
 * The tables that carry `legacy_id`, and the column that scopes a lookup (a club's rows, an
 * event's rows). Table and column names come only from here, never from a caller.
 */
const SCOPES = /** @type {const} */ ({
  clubs: null,
  users: 'club_id',
  members: 'club_id',
  seasons: 'club_id',
  events: 'club_id',
  participants: 'event_id',
  runs: 'event_id',
});

/** @typedef {keyof typeof SCOPES} LegacyTable */

/** @param {import('../sqlite.js').Db} db */
export function legacyRepo(db) {
  return {
    /**
     * Imported rows of a table: rm id → RM 3 id. `scopeId` is the club (users, members, seasons,
     * events) or the event (participants, runs); clubs take none.
     * @param {LegacyTable} table
     * @param {number | null} [scopeId]
     * @returns {Map<string, number>}
     */
    idMap(table, scopeId = null) {
      const scope = SCOPES[table];
      const rows = scope
        ? db
            .prepare(
              `SELECT id, legacy_id FROM ${table} WHERE legacy_id IS NOT NULL AND ${scope} = ?`,
            )
            .all(scopeId)
        : db.prepare(`SELECT id, legacy_id FROM ${table} WHERE legacy_id IS NOT NULL`).all();
      return new Map(rows.map((r) => [String(r.legacy_id), Number(r.id)]));
    },

    /**
     * @param {LegacyTable} table
     * @param {number} id
     * @param {string} legacyId
     */
    setLegacyId(table, id, legacyId) {
      if (!Object.hasOwn(SCOPES, table)) throw new TypeError(`No legacy ids in ${table}`);
      db.prepare(`UPDATE ${table} SET legacy_id = ? WHERE id = ?`).run(legacyId, id);
    },

    /**
     * How many of an event's runs were not imported (added in RM 3 after an import).
     * @param {number} eventId
     */
    countOwnRuns(eventId) {
      const row = db
        .prepare('SELECT COUNT(*) AS n FROM runs WHERE event_id = ? AND legacy_id IS NULL')
        .get(eventId);
      return Number(row?.n ?? 0);
    },

    /**
     * Deletes an event's imported runs, before they are written again from the backup.
     * @param {number} eventId
     */
    removeImportedRuns(eventId) {
      db.prepare('DELETE FROM runs WHERE event_id = ? AND legacy_id IS NOT NULL').run(eventId);
    },

    /**
     * Deletes an event's imported entries that the backup no longer has (and their runs).
     * @param {number} eventId
     * @param {ReadonlySet<number>} keep
     * @returns {number} How many were deleted.
     */
    removeImportedParticipantsExcept(eventId, keep) {
      const ids = db
        .prepare('SELECT id FROM participants WHERE event_id = ? AND legacy_id IS NOT NULL')
        .all(eventId)
        .map((r) => Number(r.id))
        .filter((id) => !keep.has(id));
      const remove = db.prepare('DELETE FROM participants WHERE id = ?');
      for (const id of ids) remove.run(id);
      return ids.length;
    },

    /**
     * Timer times an import wrote for an event (source 'import'), deleted before writing again.
     * @param {number} eventId
     */
    removeImportedTimes(eventId) {
      db.prepare("DELETE FROM timer_events WHERE event_id = ? AND source = 'import'").run(eventId);
    },
  };
}
