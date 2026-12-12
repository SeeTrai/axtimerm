// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_RUN_GROUPS, runGroupsRepo } from './runGroups.js';

/**
 * @typedef {'basic' | 'advanced'} ConeCounterMode
 */

/**
 * @typedef {object} Event
 * @property {number} id
 * @property {number} clubId
 * @property {number} seasonId
 * @property {string} name
 * @property {string} date YYYY-MM-DD
 * @property {number} eventNumber Points event number in the season (0 = not for points).
 * @property {boolean} countsForPoints
 * @property {string} locationName
 * @property {number} sessions
 * @property {number} currentSession
 * @property {number | null} currentRunGroupId
 * @property {number} conePenaltyMs
 * @property {number} maxRunsPerDriver 0 = unlimited.
 * @property {number} numberOfSplits
 * @property {ConeCounterMode} coneCounterMode
 * @property {boolean} uniqueNumberPerClass
 * @property {boolean} isLive
 * @property {boolean} hasCourseMap
 * @property {boolean} courseMapIsPdf The course map is a PDF (else an image), for the viewer.
 * @property {string} courseDesigner
 * @property {number | null} multiDayId The multi-day event this is a day of (phase-14).
 * @property {number} dayNumber Which day of it (1, 2, …); 0 when not a day of one.
 * @property {boolean} resultsSettled Results are kept as published: nothing scores them again.
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * Settings that can be given on create and changed later.
 * @typedef {Partial<Pick<Event, 'name' | 'date' | 'eventNumber' | 'countsForPoints' | 'locationName' | 'sessions' | 'conePenaltyMs' | 'maxRunsPerDriver' | 'numberOfSplits' | 'coneCounterMode' | 'uniqueNumberPerClass' | 'courseDesigner' | 'resultsSettled'>>} EventSettings
 */

/** camelCase → column for the settings above. */
const SETTINGS = /** @type {const} */ ([
  ['name', 'name'],
  ['date', 'date'],
  ['eventNumber', 'event_number'],
  ['countsForPoints', 'counts_for_points'],
  ['locationName', 'location_name'],
  ['sessions', 'sessions'],
  ['conePenaltyMs', 'cone_penalty_ms'],
  ['maxRunsPerDriver', 'max_runs_per_driver'],
  ['numberOfSplits', 'number_of_splits'],
  ['coneCounterMode', 'cone_counter_mode'],
  ['uniqueNumberPerClass', 'unique_number_per_class'],
  ['courseDesigner', 'course_designer'],
  ['resultsSettled', 'results_settled'],
]);

const SELECT = `SELECT id, club_id, season_id, name, date, event_number, counts_for_points,
  location_name, sessions, current_session, current_run_group_id, cone_penalty_ms,
  max_runs_per_driver, number_of_splits, cone_counter_mode, unique_number_per_class, is_live,
  course_map_path, course_designer, multi_day_id, day_number, results_settled, created_at, updated_at FROM events`;

/** @param {unknown} value */
const toDb = (value) =>
  /** @type {import('node:sqlite').SQLInputValue} */ (
    typeof value === 'boolean' ? (value ? 1 : 0) : value
  );

/** @param {import('../sqlite.js').Db} db */
export function eventsRepo(db) {
  const runGroups = runGroupsRepo(db);

  return {
    /**
     * Create an event and its run groups (rm's seven by default).
     * @param {{ clubId: number, seasonId: number, name: string, date: string, conePenaltyMs: number } & EventSettings} event
     * @param {readonly import('./runGroups.js').RunGroupInput[]} [groups]
     * @returns {Event}
     */
    create({ clubId, seasonId, ...settings }, groups = DEFAULT_RUN_GROUPS) {
      return db.transaction(() => {
        const now = db.clock();
        const given = SETTINGS.filter(([key]) => settings[key] !== undefined);
        const { lastInsertRowid } = db
          .prepare(
            `INSERT INTO events (club_id, season_id, created_at, updated_at${given
              .map(([, col]) => `, ${col}`)
              .join('')}) VALUES (?, ?, ?, ?${', ?'.repeat(given.length)})`,
          )
          .run(clubId, seasonId, now, now, ...given.map(([key]) => toDb(settings[key])));
        const id = Number(lastInsertRowid);
        runGroups.replaceAll(id, groups);
        return /** @type {Event} */ (this.getById(id));
      });
    },

    /** @param {number} id @returns {Event | null} */
    getById(id) {
      return toEvent(db.prepare(`${SELECT} WHERE id = ?`).get(id));
    },

    /**
     * The event's data counter: triggers raise it whenever its drivers or runs change
     * (migration 007). The timing service compares it to know its in-memory copy is current.
     * @param {number} id
     * @returns {number | null} Null when there is no such event.
     */
    dataRev(id) {
      const row = db.prepare('SELECT data_rev FROM events WHERE id = ?').get(id);
      return row ? Number(row.data_rev) : null;
    },

    /**
     * A club's events, newest first.
     * @param {number} clubId
     * @param {{ seasonId?: number }} [filter]
     * @returns {Event[]}
     */
    listByClub(clubId, { seasonId } = {}) {
      const rows =
        seasonId === undefined
          ? db.prepare(`${SELECT} WHERE club_id = ? ORDER BY date DESC, id DESC`).all(clubId)
          : db
              .prepare(`${SELECT} WHERE club_id = ? AND season_id = ? ORDER BY date DESC, id DESC`)
              .all(clubId, seasonId);
      return rows.map((row) => /** @type {Event} */ (toEvent(row)));
    },

    /**
     * @param {number} id
     * @param {EventSettings & { seasonId?: number }} changes
     * @returns {Event | null}
     */
    update(id, { seasonId, ...settings }) {
      /** @type {[string, import('node:sqlite').SQLInputValue][]} */
      const pairs = SETTINGS.filter(([key]) => settings[key] !== undefined).map(([key, col]) => [
        col,
        toDb(settings[key]),
      ]);
      if (seasonId !== undefined) pairs.push(['season_id', seasonId]);
      pairs.push(['updated_at', db.clock()]);
      const { changes } = db
        .prepare(`UPDATE events SET ${pairs.map(([col]) => `${col} = ?`).join(', ')} WHERE id = ?`)
        .run(...pairs.map(([, value]) => value), id);
      return Number(changes) === 0 ? null : this.getById(id);
    },

    /** @param {number} id @returns {boolean} */
    remove(id) {
      return Number(db.prepare('DELETE FROM events WHERE id = ?').run(id).changes) > 0;
    },

    /**
     * Every club's events on one day (the update check's race-day warning).
     * @param {string} date YYYY-MM-DD
     * @returns {Event[]}
     */
    listOnDate(date) {
      return db
        .prepare(`${SELECT} WHERE date = ? ORDER BY id`)
        .all(date)
        .map((row) => /** @type {Event} */ (toEvent(row)));
    },

    /** The live event, if any. @returns {Event | null} */
    getLive() {
      return toEvent(db.prepare(`${SELECT} WHERE is_live = 1`).get());
    },

    /**
     * Make this the live event, ending any other (only one per install: rm-findings.md §2,
     * `setLiveEvent`).
     * @param {number} id
     * @returns {Event | null}
     */
    setLive(id) {
      return db.transaction(() => {
        const now = db.clock();
        db.prepare(
          'UPDATE events SET is_live = 0, updated_at = ? WHERE is_live = 1 AND id <> ?',
        ).run(now, id);
        db.prepare('UPDATE events SET is_live = 1, updated_at = ? WHERE id = ?').run(now, id);
        return this.getById(id);
      });
    },

    /** @param {number} id @returns {Event | null} */
    endLive(id) {
      db.prepare('UPDATE events SET is_live = 0, updated_at = ? WHERE id = ?').run(db.clock(), id);
      return this.getById(id);
    },

    /**
     * Which session and run group is running now.
     * @param {number} id
     * @param {number} session
     * @param {number | null} runGroupId
     * @returns {Event | null}
     */
    setSession(id, session, runGroupId) {
      db.prepare(
        `UPDATE events SET current_session = ?, current_run_group_id = ?, updated_at = ?
         WHERE id = ?`,
      ).run(session, runGroupId, db.clock(), id);
      return this.getById(id);
    },

    /**
     * Where the course map file is, relative to the uploads folder.
     * @param {number} id
     * @returns {string | null}
     */
    courseMapPath(id) {
      const row = db.prepare('SELECT course_map_path FROM events WHERE id = ?').get(id);
      return row?.course_map_path == null ? null : String(row.course_map_path);
    },

    /** @param {number} id @param {string | null} relativePath */
    setCourseMapPath(id, relativePath) {
      db.prepare('UPDATE events SET course_map_path = ?, updated_at = ? WHERE id = ?').run(
        relativePath,
        db.clock(),
        id,
      );
    },

    /** @param {number} seasonId @returns {number} */
    countBySeason(seasonId) {
      return Number(
        db.prepare('SELECT COUNT(*) AS n FROM events WHERE season_id = ?').get(seasonId)?.n ?? 0,
      );
    },
  };
}

/** @param {Record<string, any> | undefined} row @returns {Event | null} */
function toEvent(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    clubId: Number(row.club_id),
    seasonId: Number(row.season_id),
    name: row.name,
    date: row.date,
    eventNumber: Number(row.event_number),
    countsForPoints: Boolean(row.counts_for_points),
    locationName: row.location_name,
    sessions: Number(row.sessions),
    currentSession: Number(row.current_session),
    currentRunGroupId: row.current_run_group_id == null ? null : Number(row.current_run_group_id),
    conePenaltyMs: Number(row.cone_penalty_ms),
    maxRunsPerDriver: Number(row.max_runs_per_driver),
    numberOfSplits: Number(row.number_of_splits),
    coneCounterMode: row.cone_counter_mode,
    uniqueNumberPerClass: Boolean(row.unique_number_per_class),
    isLive: Boolean(row.is_live),
    hasCourseMap: row.course_map_path != null,
    courseMapIsPdf: String(row.course_map_path ?? '').endsWith('.pdf'),
    courseDesigner: row.course_designer,
    multiDayId: row.multi_day_id == null ? null : Number(row.multi_day_id),
    dayNumber: Number(row.day_number ?? 0),
    resultsSettled: Boolean(row.results_settled),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}
