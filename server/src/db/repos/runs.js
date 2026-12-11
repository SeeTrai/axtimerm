// SPDX-License-Identifier: AGPL-3.0-only

// Runs and their cone hits (phase-04b P4B.2). Only the timing service writes here: it loads an
// event's runs, applies a queue operation and rescores, then saves what changed in one go.

/**
 * A run as stored: the queue fields (domain/queue/state.js), what scoring derives, and the
 * announcer snapshot taken when it finished.
 * @typedef {import('../../domain/queue/state.js').QueueRun & {
 *   eventId: number,
 *   driverRunNumber: number,
 *   totalMs: number,
 *   paxMs: number,
 *   rankOverall: number,
 *   rankClass: number,
 *   rankPax: number,
 *   rankOverallChange: number,
 *   rankClassChange: number,
 *   rankPaxChange: number,
 *   timeOffBestMs: number,
 *   timeOffPaxMs: number,
 * }} Run
 */

/** camelCase → column, for every column the service writes. */
const COLUMNS = /** @type {const} */ ([
  ['participantId', 'participant_id'],
  ['runNumber', 'run_number'],
  ['driverRunNumber', 'driver_run_number'],
  ['session', 'session'],
  ['runGroupId', 'run_group_id'],
  ['status', 'status'],
  ['rawMs', 'raw_ms'],
  ['cones', 'cones'],
  ['penalty', 'penalty'],
  ['totalMs', 'total_ms'],
  ['paxMs', 'pax_ms'],
  ['splits', 'splits_json'],
  ['finishedAt', 'finished_at'],
  ['rankOverall', 'rank_overall'],
  ['rankClass', 'rank_class'],
  ['rankPax', 'rank_pax'],
  ['rankOverallChange', 'rank_overall_change'],
  ['rankClassChange', 'rank_class_change'],
  ['rankPaxChange', 'rank_pax_change'],
  ['timeOffBestMs', 'time_off_best_ms'],
  ['timeOffPaxMs', 'time_off_pax_ms'],
]);

/** @param {Run} run @returns {import('node:sqlite').SQLInputValue[]} */
const valuesOf = (run) =>
  COLUMNS.map(([key]) => (key === 'splits' ? JSON.stringify(run.splits) : run[key]));

/** @param {import('../sqlite.js').Db} db */
export function runsRepo(db) {
  /** @param {number} runId @param {readonly import('../../domain/queue/state.js').ConeHit[]} hits */
  function writeHits(runId, hits) {
    db.prepare('DELETE FROM run_cone_hits WHERE run_id = ?').run(runId);
    const insert = db.prepare(
      'INSERT INTO run_cone_hits (run_id, station, cones) VALUES (?, ?, ?)',
    );
    for (const hit of hits) if (hit.cones > 0) insert.run(runId, hit.station, hit.cones);
  }

  return {
    /**
     * An event's runs in run order, with their cone hits.
     * @param {number} eventId
     * @returns {Run[]}
     */
    listByEvent(eventId) {
      const rows = db
        .prepare(
          `SELECT id, event_id, ${COLUMNS.map(([, col]) => col).join(', ')} FROM runs
           WHERE event_id = ? ORDER BY run_number`,
        )
        .all(eventId);
      /** @type {Map<number, import('../../domain/queue/state.js').ConeHit[]>} */
      const hits = new Map();
      const hitRows = db
        .prepare(
          `SELECT h.run_id, h.station, h.cones FROM run_cone_hits h JOIN runs r ON r.id = h.run_id
           WHERE r.event_id = ? ORDER BY h.run_id, h.station`,
        )
        .all(eventId);
      for (const h of hitRows) {
        const list = hits.get(Number(h.run_id)) ?? [];
        list.push({ station: Number(h.station), cones: Number(h.cones) });
        hits.set(Number(h.run_id), list);
      }
      return rows.map((row) => toRun(row, hits.get(Number(row.id)) ?? []));
    },

    /**
     * One page of an event's runs in run order, optionally only queued or finished ones, with the
     * total that match. Paged in SQL, and cone hits read only for the page, so a public list
     * request doesn't read the whole event.
     * @param {number} eventId
     * @param {{ status?: 'Q' | 'F', limit: number, offset: number }} page
     * @returns {{ items: Run[], total: number }}
     */
    listPage(eventId, { status, limit, offset }) {
      const where = 'event_id = ? AND (? IS NULL OR status = ?)';
      const filter = [eventId, status ?? null, status ?? null];
      const total = Number(
        db.prepare(`SELECT COUNT(*) AS n FROM runs WHERE ${where}`).get(...filter)?.n ?? 0,
      );
      const pageSql = `SELECT id FROM runs WHERE ${where} ORDER BY run_number LIMIT ? OFFSET ?`;
      const rows = db
        .prepare(
          `SELECT id, event_id, ${COLUMNS.map(([, col]) => col).join(', ')} FROM runs
           WHERE id IN (${pageSql}) ORDER BY run_number`,
        )
        .all(...filter, limit, offset);
      /** @type {Map<number, import('../../domain/queue/state.js').ConeHit[]>} */
      const hits = new Map();
      const hitRows = db
        .prepare(
          `SELECT run_id, station, cones FROM run_cone_hits WHERE run_id IN (${pageSql})
           ORDER BY run_id, station`,
        )
        .all(...filter, limit, offset);
      for (const h of hitRows) {
        const list = hits.get(Number(h.run_id)) ?? [];
        list.push({ station: Number(h.station), cones: Number(h.cones) });
        hits.set(Number(h.run_id), list);
      }
      return { items: rows.map((row) => toRun(row, hits.get(Number(row.id)) ?? [])), total };
    },

    /**
     * One run with its cone hits, or null (the run detail page).
     * @param {number} id
     * @returns {Run | null}
     */
    getFull(id) {
      const row = db
        .prepare(
          `SELECT id, event_id, ${COLUMNS.map(([, col]) => col).join(', ')} FROM runs WHERE id = ?`,
        )
        .get(id);
      if (!row) return null;
      const hits = db
        .prepare('SELECT station, cones FROM run_cone_hits WHERE run_id = ? ORDER BY station')
        .all(id)
        .map((h) => ({ station: Number(h.station), cones: Number(h.cones) }));
      return toRun(row, hits);
    },

    /**
     * The ids of a driver's finished runs (not queued ones), in run order.
     * @param {number} participantId
     * @returns {number[]}
     */
    finishedIds(participantId) {
      return db
        .prepare(
          "SELECT id FROM runs WHERE participant_id = ? AND status = 'F' ORDER BY run_number",
        )
        .all(participantId)
        .map((row) => Number(row.id));
    },

    /**
     * The id of a driver's queued run (waiting or on course), or null when they aren't in line.
     * @param {number} participantId
     * @returns {number | null}
     */
    queuedId(participantId) {
      const row = db
        .prepare(
          "SELECT id FROM runs WHERE participant_id = ? AND status = 'Q' ORDER BY run_number LIMIT 1",
        )
        .get(participantId);
      return row ? Number(row.id) : null;
    },

    /**
     * One run (without its cone hits), or null.
     * @param {number} id
     * @returns {{ id: number, eventId: number, status: 'Q' | 'F' } | null}
     */
    getById(id) {
      const row = db.prepare('SELECT id, event_id, status FROM runs WHERE id = ?').get(id);
      return row
        ? {
            id: Number(row.id),
            eventId: Number(row.event_id),
            status: /** @type {'Q' | 'F'} */ (row.status),
          }
        : null;
    },

    /**
     * Writes one operation's changes. Run numbers are unique per event and an operation can
     * shift many at once, so changed rows are first parked on negative numbers, then written.
     * Call inside the caller's transaction.
     * @param {number} eventId
     * @param {{ inserted: readonly Run[], updated: readonly Run[], deleted: readonly number[] }} changes
     * @returns {Map<number, number>} Temporary id → new id, for the inserted runs.
     */
    saveChanges(eventId, { inserted, updated, deleted }) {
      const now = db.clock();
      const remove = db.prepare('DELETE FROM runs WHERE id = ? AND event_id = ?');
      for (const id of deleted) remove.run(id, eventId);
      const park = db.prepare('UPDATE runs SET run_number = ? WHERE id = ?');
      for (const run of updated) park.run(-run.id, run.id);
      const update = db.prepare(
        `UPDATE runs SET ${COLUMNS.map(([, col]) => `${col} = ?`).join(', ')}, updated_at = ?
         WHERE id = ? AND event_id = ?`,
      );
      for (const run of updated) {
        update.run(...valuesOf(run), now, run.id, eventId);
        writeHits(run.id, run.coneHits);
      }
      const insert = db.prepare(
        `INSERT INTO runs (event_id, ${COLUMNS.map(([, col]) => col).join(', ')}, created_at,
           updated_at) VALUES (?${', ?'.repeat(COLUMNS.length)}, ?, ?)`,
      );
      /** @type {Map<number, number>} */
      const ids = new Map();
      for (const run of inserted) {
        const id = Number(insert.run(eventId, ...valuesOf(run), now, now).lastInsertRowid);
        ids.set(run.id, id);
        writeHits(id, run.coneHits);
      }
      return ids;
    },
  };
}

/**
 * @param {Record<string, any>} row
 * @param {import('../../domain/queue/state.js').ConeHit[]} coneHits
 * @returns {Run}
 */
function toRun(row, coneHits) {
  return {
    id: Number(row.id),
    eventId: Number(row.event_id),
    participantId: Number(row.participant_id),
    runNumber: Number(row.run_number),
    driverRunNumber: Number(row.driver_run_number),
    session: Number(row.session),
    runGroupId: row.run_group_id == null ? null : Number(row.run_group_id),
    status: row.status,
    rawMs: Number(row.raw_ms),
    cones: Number(row.cones),
    coneHits,
    penalty: row.penalty,
    totalMs: Number(row.total_ms),
    paxMs: Number(row.pax_ms),
    splits: JSON.parse(row.splits_json),
    finishedAt: row.finished_at == null ? null : Number(row.finished_at),
    rankOverall: Number(row.rank_overall),
    rankClass: Number(row.rank_class),
    rankPax: Number(row.rank_pax),
    rankOverallChange: Number(row.rank_overall_change),
    rankClassChange: Number(row.rank_class_change),
    rankPaxChange: Number(row.rank_pax_change),
    timeOffBestMs: Number(row.time_off_best_ms),
    timeOffPaxMs: Number(row.time_off_pax_ms),
  };
}
