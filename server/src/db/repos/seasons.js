// SPDX-License-Identifier: AGPL-3.0-only
import { pointsTablesRepo } from './pointsTables.js';
import { seasonClassesRepo } from './seasonClasses.js';

/**
 * @typedef {'table' | 'besttimediffpct'} ClassPointsMethod
 * @typedef {'best' | 'sum_best_per_session' | 'sum_all'} TimeCalcMethod
 * @typedef {'rm' | 'finishes'} StandingsTieRule
 */

/**
 * @typedef {object} Season
 * @property {number} id
 * @property {number} clubId
 * @property {number} year
 * @property {number} conePenaltyMs
 * @property {number} totalEvents Planned events in the season.
 * @property {number} classMaxEvents Best N events count for class points (0 = all).
 * @property {number} paxMaxEvents Best N events count for PAX points (0 = all).
 * @property {number} eventsToQualify
 * @property {ClassPointsMethod} classPointsMethod
 * @property {TimeCalcMethod} timeCalcMethod
 * @property {number} minClassPoints
 * @property {number} minPaxPoints
 * @property {StandingsTieRule} standingsTieRule How season standings break tied totals.
 */

/**
 * @typedef {Partial<Omit<Season, 'id' | 'clubId' | 'year'>>} SeasonSettings
 */

const COLUMNS = `id, club_id, year, cone_penalty_ms, total_events, class_max_events,
  pax_max_events, events_to_qualify, class_points_method, time_calc_method, min_class_points,
  min_pax_points, standings_tie_rule`;

/** Settings columns, camelCase → snake_case, in the order used for inserts and copies. */
const SETTINGS = /** @type {const} */ ([
  ['conePenaltyMs', 'cone_penalty_ms'],
  ['totalEvents', 'total_events'],
  ['classMaxEvents', 'class_max_events'],
  ['paxMaxEvents', 'pax_max_events'],
  ['eventsToQualify', 'events_to_qualify'],
  ['classPointsMethod', 'class_points_method'],
  ['timeCalcMethod', 'time_calc_method'],
  ['minClassPoints', 'min_class_points'],
  ['minPaxPoints', 'min_pax_points'],
  ['standingsTieRule', 'standings_tie_rule'],
]);

/** @param {import('../sqlite.js').Db} db */
export function seasonsRepo(db) {
  const classes = seasonClassesRepo(db);
  const points = pointsTablesRepo(db);

  return {
    /**
     * @param {{ clubId: number, year: number } & SeasonSettings} season
     * @returns {Season}
     */
    create({ clubId, year, ...settings }) {
      const given = SETTINGS.filter(([key]) => settings[key] !== undefined);
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO seasons (club_id, year${given.map(([, col]) => `, ${col}`).join('')})
           VALUES (?, ?${', ?'.repeat(given.length)})`,
        )
        .run(clubId, year, ...given.map(([key]) => /** @type {any} */ (settings[key])));
      return /** @type {Season} */ (this.getById(Number(lastInsertRowid)));
    },

    /** @param {number} id @returns {Season | null} */
    getById(id) {
      return toSeason(db.prepare(`SELECT ${COLUMNS} FROM seasons WHERE id = ?`).get(id));
    },

    /** @param {number} clubId @param {number} year @returns {Season | null} */
    getByYear(clubId, year) {
      return toSeason(
        db
          .prepare(`SELECT ${COLUMNS} FROM seasons WHERE club_id = ? AND year = ?`)
          .get(clubId, year),
      );
    },

    /**
     * A season with its classes and points tables.
     * @param {number} id
     */
    getWithClasses(id) {
      const season = this.getById(id);
      if (!season) return null;
      return { ...season, classes: classes.list(id), pointsTables: points.get(id) };
    },

    /** @param {number} clubId @returns {Season[]} Newest year first. */
    listByClub(clubId) {
      return db
        .prepare(`SELECT ${COLUMNS} FROM seasons WHERE club_id = ? ORDER BY year DESC`)
        .all(clubId)
        .map((row) => /** @type {Season} */ (toSeason(row)));
    },

    /**
     * Change settings (and optionally the year). Fields left undefined keep their value.
     * @param {number} id
     * @param {SeasonSettings & { year?: number }} changes
     * @returns {Season | null}
     */
    update(id, changes) {
      const pairs = [['year', 'year'], ...SETTINGS].filter(
        ([key]) => /** @type {any} */ (changes)[key] !== undefined,
      );
      if (pairs.length > 0) {
        db.prepare(
          `UPDATE seasons SET ${pairs.map(([, col]) => `${col} = ?`).join(', ')} WHERE id = ?`,
        ).run(...pairs.map(([key]) => /** @type {any} */ (changes)[key]), id);
      }
      return this.getById(id);
    },

    /** @param {number} id @returns {boolean} Whether a season was deleted. */
    remove(id) {
      return Number(db.prepare('DELETE FROM seasons WHERE id = ?').run(id).changes) > 0;
    },

    /**
     * A new season for `newYear` with the settings, classes and points tables of `seasonId`,
     * in one transaction.
     * @param {number} seasonId
     * @param {number} newYear
     * @returns {Season}
     */
    copyFrom(seasonId, newYear) {
      return db.transaction(() => {
        const source = this.getById(seasonId);
        if (!source) throw new Error(`Season ${seasonId} not found`);
        const { id: _id, year: _year, ...settings } = source;
        const created = this.create({ ...settings, year: newYear });
        classes.replaceAll(created.id, classes.list(seasonId));
        points.replace(created.id, points.get(seasonId));
        return created;
      });
    },
  };
}

/** @param {Record<string, any> | undefined} row @returns {Season | null} */
function toSeason(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    clubId: Number(row.club_id),
    year: Number(row.year),
    conePenaltyMs: Number(row.cone_penalty_ms),
    totalEvents: Number(row.total_events),
    classMaxEvents: Number(row.class_max_events),
    paxMaxEvents: Number(row.pax_max_events),
    eventsToQualify: Number(row.events_to_qualify),
    classPointsMethod: row.class_points_method,
    timeCalcMethod: row.time_calc_method,
    minClassPoints: Number(row.min_class_points),
    minPaxPoints: Number(row.min_pax_points),
    standingsTieRule: row.standings_tie_rule,
  };
}
