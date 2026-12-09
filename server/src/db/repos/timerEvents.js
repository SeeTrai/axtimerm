// SPDX-License-Identifier: AGPL-3.0-only

// Every time the timer or a person sent, matched to a run or not (rm's `times`), plus the start
// and reset events the chrono service replays after a restart (phase-04b P4B.2).

/**
 * @typedef {'hardware' | 'manual' | 'replay' | 'keeper' | 'import'} TimerSource
 * @typedef {'start' | 'finish' | 'split' | 'reset_start' | 'reset_finish' | 'remove_start' | 'clear'} TimerKind
 * @typedef {object} TimerEvent
 * @property {number} id
 * @property {number} eventId
 * @property {TimerSource} source
 * @property {TimerKind} kind
 * @property {number | null} rawMs
 * @property {string | null} stamp Device clock reading, as sent.
 * @property {number | null} runId The run it went to, if any.
 * @property {number | null} startId `remove_start`: the timer event id of the start it removes.
 * @property {number} at Epoch ms.
 */

/** @param {import('../sqlite.js').Db} db */
export function timerEventsRepo(db) {
  return {
    /**
     * @param {Omit<TimerEvent, 'id' | 'rawMs' | 'stamp' | 'runId' | 'startId'> & Partial<Pick<TimerEvent, 'rawMs' | 'stamp' | 'runId' | 'startId'>>} entry
     * @returns {number} The new id.
     */
    record({
      eventId,
      source,
      kind,
      rawMs = null,
      stamp = null,
      runId = null,
      startId = null,
      at,
    }) {
      return Number(
        db
          .prepare(
            `INSERT INTO timer_events (event_id, source, kind, raw_ms, stamp, run_id, start_id, at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(eventId, source, kind, rawMs, stamp, runId, startId, at).lastInsertRowid,
      );
    },

    /**
     * An event's timer events, oldest first. `afterId` pages forward.
     * @param {number} eventId
     * @param {{ afterId?: number, limit?: number }} [page]
     * @returns {TimerEvent[]}
     */
    listByEvent(eventId, { afterId = 0, limit = 100_000 } = {}) {
      return db
        .prepare(
          `SELECT id, event_id, source, kind, raw_ms, stamp, run_id, start_id, at FROM timer_events
           WHERE event_id = ? AND id > ? ORDER BY id LIMIT ?`,
        )
        .all(eventId, afterId, limit)
        .map((row) => ({
          id: Number(row.id),
          eventId: Number(row.event_id),
          source: /** @type {TimerSource} */ (row.source),
          kind: /** @type {TimerKind} */ (row.kind),
          rawMs: row.raw_ms == null ? null : Number(row.raw_ms),
          stamp: row.stamp == null ? null : String(row.stamp),
          runId: row.run_id == null ? null : Number(row.run_id),
          startId: row.start_id == null ? null : Number(row.start_id),
          at: Number(row.at),
        }));
    },

    /**
     * The runs taken off course by `remove_start` (Time Keeper "Left course"), at any time.
     * @param {number} eventId
     * @returns {number[]}
     */
    leftCourseRunIds(eventId) {
      return db
        .prepare(
          `SELECT run_id FROM timer_events
           WHERE event_id = ? AND kind = 'remove_start' AND run_id IS NOT NULL`,
        )
        .all(eventId)
        .map((row) => Number(row.run_id));
    },

    /**
     * Timer events since the last `clear` (the chrono service's on-course state is rebuilt from
     * these after a restart).
     * @param {number} eventId
     * @returns {TimerEvent[]}
     */
    sinceLastClear(eventId) {
      const row = db
        .prepare(`SELECT MAX(id) AS id FROM timer_events WHERE event_id = ? AND kind = 'clear'`)
        .get(eventId);
      return this.listByEvent(eventId, { afterId: Number(row?.id ?? 0) });
    },
  };
}
