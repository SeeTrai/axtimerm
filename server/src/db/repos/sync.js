// SPDX-License-Identifier: GPL-3.0-only

// Live results sync (phase-10 P10.1): the club keys, which events are published, and the outbox
// that migration 010's triggers fill. See conversion/sync-protocol.md.

/**
 * @typedef {'event' | 'participant' | 'run' | 'stats'} ChangeKind
 */

/**
 * One waiting change: "this row changed (or went away), send it as it is now".
 * @typedef {object} OutboxRow
 * @property {number} id The change id; higher is newer.
 * @property {number} clubId
 * @property {number} eventId
 * @property {string} liveId
 * @property {ChangeKind} kind
 * @property {number} rowId 0 for `event` and `stats`.
 * @property {boolean} deleted
 */

/**
 * A published event.
 * @typedef {object} SyncState
 * @property {number} eventId
 * @property {number} clubId
 * @property {string} liveId
 * @property {boolean} enabled
 * @property {boolean} needsFull The whole event goes next (first publish, after a restore, or
 *   the live server asked for it).
 * @property {string | null} liveUrl
 * @property {number | null} lastSentAt
 * @property {string | null} lastError
 */

/** @param {Record<string, unknown>} row @returns {OutboxRow} */
const toOutboxRow = (row) => ({
  id: Number(row.id),
  clubId: Number(row.club_id),
  eventId: Number(row.event_id),
  liveId: String(row.live_id),
  kind: /** @type {ChangeKind} */ (row.kind),
  rowId: Number(row.row_id),
  deleted: row.deleted === 1,
});

/** @param {Record<string, unknown> | undefined} row @returns {SyncState | null} */
const toState = (row) =>
  row
    ? {
        eventId: Number(row.event_id),
        clubId: Number(row.club_id),
        liveId: String(row.live_id),
        enabled: row.enabled === 1,
        needsFull: row.needs_full === 1,
        liveUrl: row.live_url === null ? null : String(row.live_url),
        lastSentAt: row.last_sent_at === null ? null : Number(row.last_sent_at),
        lastError: row.last_error === null ? null : String(row.last_error),
      }
    : null;

const STATE = `SELECT event_id, club_id, live_id, enabled, needs_full, live_url, last_sent_at,
  last_error FROM sync_state`;

/** @param {import('../sqlite.js').Db} db */
export function syncRepo(db) {
  return {
    /** @param {number} clubId @returns {string | null} */
    clubKey(clubId) {
      const row = db.prepare('SELECT club_key FROM sync_clubs WHERE club_id = ?').get(clubId);
      return row ? String(row.club_key) : null;
    },

    /** Sets or (with null) removes a club's key. @param {number} clubId @param {string | null} key */
    setClubKey(clubId, key) {
      if (key === null) {
        db.prepare('DELETE FROM sync_clubs WHERE club_id = ?').run(clubId);
        return;
      }
      db.prepare(
        `INSERT INTO sync_clubs (club_id, club_key, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (club_id) DO UPDATE SET club_key = excluded.club_key,
           updated_at = excluded.updated_at`,
      ).run(clubId, key, db.clock());
    },

    /** @param {number} eventId @returns {SyncState | null} */
    state(eventId) {
      return toState(db.prepare(`${STATE} WHERE event_id = ?`).get(eventId));
    },

    /** Every published event, enabled or paused. @returns {SyncState[]} */
    states() {
      return db
        .prepare(`${STATE} ORDER BY event_id`)
        .all()
        .map((row) => /** @type {SyncState} */ (toState(row)));
    },

    /**
     * Publishes an event, or turns a paused one back on. Either way the whole event goes next,
     * since nothing was noted while it was off. The live id is kept once made.
     * @param {{ eventId: number, clubId: number, liveId: string }} args
     */
    publish({ eventId, clubId, liveId }) {
      const now = db.clock();
      db.prepare(
        `INSERT INTO sync_state (event_id, club_id, live_id, enabled, needs_full, created_at,
           updated_at) VALUES (?, ?, ?, 1, 1, ?, ?)
         ON CONFLICT (event_id) DO UPDATE SET enabled = 1, needs_full = 1,
           updated_at = excluded.updated_at`,
      ).run(eventId, clubId, liveId, now, now);
    },

    /**
     * Stops noting changes for an event. What was waiting is dropped: turning it back on sends
     * the whole event anyway. The event stays on the live server.
     * @param {number} eventId
     */
    pause(eventId) {
      db.prepare('UPDATE sync_state SET enabled = 0, updated_at = ? WHERE event_id = ?').run(
        db.clock(),
        eventId,
      );
      db.prepare(
        'DELETE FROM sync_outbox WHERE live_id = (SELECT live_id FROM sync_state WHERE event_id = ?)',
      ).run(eventId);
    },

    /**
     * Marks events to be sent whole next time: one, or every published event (after a restore,
     * when change ids may have gone back).
     * @param {number} [eventId]
     */
    needFull(eventId) {
      if (eventId === undefined) {
        db.prepare('UPDATE sync_state SET needs_full = 1').run();
      } else {
        db.prepare('UPDATE sync_state SET needs_full = 1 WHERE event_id = ?').run(eventId);
      }
    },

    /**
     * Waiting changes, oldest first.
     * @param {{ limit?: number }} [options]
     * @returns {OutboxRow[]}
     */
    pending({ limit = 1000 } = {}) {
      return db
        .prepare(
          `SELECT id, club_id, event_id, live_id, kind, row_id, deleted FROM sync_outbox
           ORDER BY id LIMIT ?`,
        )
        .all(limit)
        .map(toOutboxRow);
    },

    /** How many changes wait, per event id. @returns {Map<number, number>} */
    pendingCounts() {
      const rows = db
        .prepare('SELECT event_id, COUNT(*) AS n FROM sync_outbox GROUP BY event_id')
        .all();
      return new Map(rows.map((r) => [Number(r.event_id), Number(r.n)]));
    },

    /**
     * Takes sent changes out, by id: a newer change to the same row has a new id and stays.
     * @param {readonly number[]} ids
     */
    removeSent(ids) {
      const remove = db.prepare('DELETE FROM sync_outbox WHERE id = ?');
      for (const id of ids) remove.run(id);
    },

    /**
     * Takes out every waiting change of an event up to `throughId`: sent as part of the whole
     * event.
     * @param {string} liveId
     * @param {number} throughId
     */
    removeCoveredBy(liveId, throughId) {
      db.prepare('DELETE FROM sync_outbox WHERE live_id = ? AND id <= ?').run(liveId, throughId);
    },

    /**
     * A fresh change id, higher than any the outbox has handed out: the id every row of a
     * whole-event send carries.
     * @returns {number}
     */
    nextChangeId() {
      db.prepare(
        `INSERT INTO sqlite_sequence (name, seq) SELECT 'sync_outbox', 0
         WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'sync_outbox')`,
      ).run();
      const row = db
        .prepare(
          "UPDATE sqlite_sequence SET seq = seq + 1 WHERE name = 'sync_outbox' RETURNING seq",
        )
        .get();
      return Number(row?.seq);
    },

    /**
     * What the live server said about an event after a send.
     * @param {number} eventId
     * @param {{ at: number, url?: string | null, full?: boolean, error?: string | null }} result
     */
    recordSend(eventId, { at, url, full = false, error = null }) {
      if (error) {
        db.prepare('UPDATE sync_state SET last_error = ?, updated_at = ? WHERE event_id = ?').run(
          error,
          at,
          eventId,
        );
        return;
      }
      db.prepare(
        `UPDATE sync_state SET last_sent_at = ?, last_error = NULL, updated_at = ?,
           live_url = COALESCE(?, live_url), needs_full = CASE WHEN ? THEN 0 ELSE needs_full END
         WHERE event_id = ?`,
      ).run(at, at, url ?? null, full ? 1 : 0, eventId);
    },
  };
}
