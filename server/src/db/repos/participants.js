// SPDX-License-Identifier: AGPL-3.0-only

import { formatEntryCode } from '../../domain/entryCode.js';

/**
 * An event entry. Name, car and class are copied in at registration (phase-03 "Participant
 * snapshot"), so results never change when a member or the season's classes are edited later.
 * @typedef {object} Participant
 * @property {number} id
 * @property {number} eventId
 * @property {number | null} memberId
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} carNumber
 * @property {number | null} carYear
 * @property {string} carMake
 * @property {string} carModel
 * @property {string} carColor
 * @property {string} className
 * @property {string} paxClass
 * @property {number} paxIndexE4
 * @property {boolean} isLadies
 * @property {boolean} isFun
 * @property {number | null} runGroupId
 * @property {boolean} checkedIn
 * @property {boolean} teched
 * @property {string} techNote What tech inspection noted (P3.6).
 * @property {boolean} paid
 * @property {boolean} isRookie
 * @property {boolean} isPlaceholder An "UNKNOWN DRIVER" entry for a car queued before it was found (P4B.1).
 * @property {string} workerRole
 * @property {string} externalId
 * @property {string} notes
 * @property {number | null} previousDayParticipantId The same driver's entry on the day before, on a
 *   day of a multi-day event (phase-14). Set through `setPreviousDay`, never with the other fields.
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {string} entryCode The code on the entry's label, for scanners (issue #157).
 */

/**
 * Fields set at registration and changeable afterwards.
 * @typedef {Partial<Omit<Participant, 'id' | 'eventId' | 'createdAt' | 'updatedAt' | 'entryCode' | 'previousDayParticipantId'>>} ParticipantFields
 */

/** camelCase → column for the fields above. Cached results columns are the scoring service's. */
const COLUMNS = /** @type {const} */ ([
  ['memberId', 'member_id'],
  ['firstName', 'first_name'],
  ['lastName', 'last_name'],
  ['carNumber', 'car_number'],
  ['carYear', 'car_year'],
  ['carMake', 'car_make'],
  ['carModel', 'car_model'],
  ['carColor', 'car_color'],
  ['className', 'class_name'],
  ['paxClass', 'pax_class'],
  ['paxIndexE4', 'pax_index_e4'],
  ['isLadies', 'is_ladies'],
  ['isFun', 'is_fun'],
  ['runGroupId', 'run_group_id'],
  ['checkedIn', 'checked_in'],
  ['teched', 'teched'],
  ['techNote', 'tech_note'],
  ['paid', 'paid'],
  ['isRookie', 'is_rookie'],
  ['isPlaceholder', 'is_placeholder'],
  ['workerRole', 'worker_role'],
  ['externalId', 'external_id'],
  ['notes', 'notes'],
]);

/**
 * The class group an entry is placed in, as `classGroupOf` in domain/scoring/rankings.js works it
 * out: the PAX class when set, otherwise the class without colons. In SQL, so the history's
 * "2 of 12" counts the same drivers the class place was among.
 * @param {string} t table alias
 */
const CLASS_GROUP = (t) =>
  `CASE WHEN ${t}.pax_class <> '' THEN ${t}.pax_class ELSE REPLACE(${t}.class_name, ':', '') END`;

/**
 * One event on a member's history (parity CA-12). Ranks are 0 and times 0 before the driver has a
 * counted run.
 * @typedef {object} MemberEventHistory
 * @property {number} eventId
 * @property {string} eventName
 * @property {string} date YYYY-MM-DD
 * @property {number} seasonId
 * @property {boolean} countsForPoints
 * @property {number} participantId
 * @property {string} className
 * @property {string} carNumber
 * @property {boolean} isFun
 * @property {number} classSize entries in that class group at that event (the class place's field)
 * @property {number} bestMs
 * @property {number} bestPaxMs
 * @property {number} totalRuns
 * @property {number} totalCones
 * @property {number} rankOverall
 * @property {number} rankClass
 * @property {number} rankPax
 * @property {number} classPointsE3
 * @property {number} paxPointsE3
 */

const SELECT = `SELECT id, event_id, ${COLUMNS.map(([, col]) => col).join(', ')},
  previous_day_participant_id, created_at, updated_at FROM participants`;

/**
 * The cached results the timing service writes after rescoring (phase-04b P4B.2), as
 * `scoreEvent` names them → column.
 * @type {readonly (readonly [keyof import('../../domain/scoring/types.js').ParticipantResults, string])[]}
 */
const RESULT_COLUMNS = Object.freeze([
  ['bestMs', 'best_ms'],
  ['bestPaxMs', 'best_pax_ms'],
  ['totalRuns', 'total_runs'],
  ['countedRuns', 'counted_runs'],
  ['totalCones', 'total_cones'],
  ['totalDnfs', 'total_dnfs'],
  ['totalReruns', 'total_reruns'],
  ['rankOverall', 'rank_overall'],
  ['diffOverallMs', 'diff_overall_ms'],
  ['diffPrevOverallMs', 'diff_prev_overall_ms'],
  ['rankPax', 'rank_pax'],
  ['diffPaxMs', 'diff_pax_ms'],
  ['diffPrevPaxMs', 'diff_prev_pax_ms'],
  ['paxPointsE3', 'pax_points_e3'],
  ['rankClass', 'rank_class'],
  ['diffClassMs', 'diff_class_ms'],
  ['diffPrevClassMs', 'diff_prev_class_ms'],
  ['classPointsE3', 'class_points_e3'],
]);

/**
 * The combined results of a multi-day event (phase-14 P14.4), cached on day 2 and later entries:
 * `combineSegments` names → column. `combinedSegments` is stored as `combined_days`.
 * @typedef {{
 *   combinedMs: number, combinedPaxMs: number, combinedDays: number,
 *   rankCombinedOverall: number, diffCombinedOverallMs: number, diffPrevCombinedOverallMs: number,
 *   rankCombinedPax: number, diffCombinedPaxMs: number, diffPrevCombinedPaxMs: number,
 *   rankCombinedClass: number, diffCombinedClassMs: number, diffPrevCombinedClassMs: number,
 *   combinedFlags: number,
 * }} CombinedColumns
 * @type {readonly (readonly [keyof CombinedColumns, string])[]}
 */
export const COMBINED_COLUMNS = Object.freeze([
  ['combinedMs', 'combined_ms'],
  ['combinedPaxMs', 'combined_pax_ms'],
  ['combinedDays', 'combined_days'],
  ['rankCombinedOverall', 'rank_combined_overall'],
  ['diffCombinedOverallMs', 'diff_combined_overall_ms'],
  ['diffPrevCombinedOverallMs', 'diff_prev_combined_overall_ms'],
  ['rankCombinedPax', 'rank_combined_pax'],
  ['diffCombinedPaxMs', 'diff_combined_pax_ms'],
  ['diffPrevCombinedPaxMs', 'diff_prev_combined_pax_ms'],
  ['rankCombinedClass', 'rank_combined_class'],
  ['diffCombinedClassMs', 'diff_combined_class_ms'],
  ['diffPrevCombinedClassMs', 'diff_prev_combined_class_ms'],
  ['combinedFlags', 'combined_flags'],
]);

/**
 * What combining a day needs of each entry (phase-14 P14.4).
 * @typedef {{
 *   id: number, previousDayParticipantId: number | null, carNumber: string, className: string,
 *   paxClass: string, paxIndexE4: number, isFun: boolean, isLadies: boolean, bestMs: number,
 *   bestPaxMs: number,
 * } & CombinedColumns} CombineRow
 */

/** @param {unknown} value */
const toDb = (value) =>
  /** @type {import('node:sqlite').SQLInputValue} */ (
    typeof value === 'boolean' ? (value ? 1 : 0) : value
  );

/** @param {import('../sqlite.js').Db} db */
export function participantsRepo(db) {
  return {
    /**
     * @param {{ eventId: number, firstName: string, lastName: string, carNumber: string, className: string } & ParticipantFields} entry
     * @returns {number} The new id.
     */
    create({ eventId, ...fields }) {
      const now = db.clock();
      const given = COLUMNS.filter(([key]) => fields[key] !== undefined);
      return Number(
        db
          .prepare(
            `INSERT INTO participants (event_id, created_at, updated_at${given
              .map(([, col]) => `, ${col}`)
              .join('')}) VALUES (?, ?, ?${', ?'.repeat(given.length)})`,
          )
          .run(eventId, now, now, ...given.map(([key]) => toDb(fields[key]))).lastInsertRowid,
      );
    },

    /**
     * Link an entry to the same driver's entry on the day before (phase-14), or unlink it.
     * @param {number} id
     * @param {number | null} previousId
     */
    setPreviousDay(id, previousId) {
      db.prepare(
        'UPDATE participants SET previous_day_participant_id = ?, updated_at = ? WHERE id = ?',
      ).run(previousId, db.clock(), id);
    },

    /** @param {number} id @returns {Participant | null} */
    getById(id) {
      return toParticipant(db.prepare(`${SELECT} WHERE id = ?`).get(id));
    },

    /**
     * An event's entries, by car number then name.
     * @param {number} eventId
     * @returns {Participant[]}
     */
    listByEvent(eventId) {
      return db
        .prepare(
          `${SELECT} WHERE event_id = ?
           ORDER BY CAST(car_number AS INTEGER), car_number, last_name COLLATE NOCASE, id`,
        )
        .all(eventId)
        .map((row) => /** @type {Participant} */ (toParticipant(row)));
    },

    /**
     * @param {number} id
     * @param {ParticipantFields} changes Undefined fields keep their value.
     * @returns {Participant | null}
     */
    update(id, changes) {
      /** @type {[string, import('node:sqlite').SQLInputValue][]} */
      const pairs = COLUMNS.filter(([key]) => changes[key] !== undefined).map(([key, col]) => [
        col,
        toDb(changes[key]),
      ]);
      pairs.push(['updated_at', db.clock()]);
      const result = db
        .prepare(
          `UPDATE participants SET ${pairs.map(([col]) => `${col} = ?`).join(', ')} WHERE id = ?`,
        )
        .run(...pairs.map(([, value]) => value), id);
      return Number(result.changes) === 0 ? null : this.getById(id);
    },

    /**
     * The club member numbers of an event's entries that are linked to a member and have one, by
     * entry id (results CSV, P6.6).
     * @param {number} eventId
     * @returns {Map<number, string>}
     */
    memberNumbersByEvent(eventId) {
      const rows = db
        .prepare(
          `SELECT p.id, m.club_member_no FROM participants p JOIN members m ON m.id = p.member_id
           WHERE p.event_id = ? AND m.club_member_no <> ''`,
        )
        .all(eventId);
      return new Map(rows.map((row) => [Number(row.id), String(row.club_member_no)]));
    },

    /**
     * The cached results of an event's entries, by id.
     * @param {number} eventId
     * @returns {Map<number, import('../../domain/scoring/types.js').ParticipantResults>}
     */
    resultsByEvent(eventId) {
      const rows = db
        .prepare(
          `SELECT id, ${RESULT_COLUMNS.map(([, col]) => col).join(', ')} FROM participants
           WHERE event_id = ?`,
        )
        .all(eventId);
      return new Map(
        rows.map((row) => [
          Number(row.id),
          /** @type {import('../../domain/scoring/types.js').ParticipantResults} */ (
            Object.fromEntries(RESULT_COLUMNS.map(([key, col]) => [key, Number(row[col])]))
          ),
        ]),
      );
    },

    /**
     * Writes an entry's cached results. Only the timing service calls this, and the RM 2 import
     * for results it keeps as published.
     * @param {number} id
     * @param {import('../../domain/scoring/types.js').ParticipantResults} results
     */
    saveResults(id, results) {
      db.prepare(
        `UPDATE participants SET ${RESULT_COLUMNS.map(([, col]) => `${col} = ?`).join(', ')}
         WHERE id = ?`,
      ).run(...RESULT_COLUMNS.map(([key]) => results[key]), id);
    },

    /**
     * Each entry of an event with its day's best, class and stored combined results, for
     * combining a multi-day event.
     * @param {number} eventId
     * @returns {CombineRow[]}
     */
    combineRows(eventId) {
      const rows = db
        .prepare(
          `SELECT id, previous_day_participant_id, car_number, class_name, pax_class, pax_index_e4,
             is_fun, is_ladies, best_ms, best_pax_ms,
             ${COMBINED_COLUMNS.map(([, col]) => col).join(', ')}
           FROM participants WHERE event_id = ? ORDER BY id`,
        )
        .all(eventId);
      return rows.map((row) => ({
        id: Number(row.id),
        previousDayParticipantId:
          row.previous_day_participant_id === null ? null : Number(row.previous_day_participant_id),
        carNumber: String(row.car_number),
        className: String(row.class_name),
        paxClass: String(row.pax_class),
        paxIndexE4: Number(row.pax_index_e4),
        isFun: Boolean(row.is_fun),
        isLadies: Boolean(row.is_ladies),
        bestMs: Number(row.best_ms),
        bestPaxMs: Number(row.best_pax_ms),
        .../** @type {CombinedColumns} */ (
          Object.fromEntries(COMBINED_COLUMNS.map(([key, col]) => [key, Number(row[col])]))
        ),
      }));
    },

    /**
     * The stored combined results of an event's entries, by id.
     * @param {number} eventId
     * @returns {Map<number, CombinedColumns>}
     */
    combinedByEvent(eventId) {
      const rows = db
        .prepare(
          `SELECT id, ${COMBINED_COLUMNS.map(([, col]) => col).join(', ')} FROM participants
           WHERE event_id = ?`,
        )
        .all(eventId);
      return new Map(
        rows.map((row) => [
          Number(row.id),
          /** @type {CombinedColumns} */ (
            Object.fromEntries(COMBINED_COLUMNS.map(([key, col]) => [key, Number(row[col])]))
          ),
        ]),
      );
    },

    /**
     * Writes an entry's combined results. Only the timing service calls this.
     * @param {number} id
     * @param {CombinedColumns} combined
     */
    saveCombined(id, combined) {
      db.prepare(
        `UPDATE participants SET ${COMBINED_COLUMNS.map(([, col]) => `${col} = ?`).join(', ')}
         WHERE id = ?`,
      ).run(...COMBINED_COLUMNS.map(([key]) => combined[key]), id);
    },

    /**
     * Clears the combined results of an event's entries (a day that left its multi-day event).
     * Returns how many entries had any.
     * @param {number} eventId
     */
    clearCombined(eventId) {
      return Number(
        db
          .prepare(
            `UPDATE participants SET ${COMBINED_COLUMNS.map(([, col]) => `${col} = 0`).join(', ')}
             WHERE event_id = ? AND (${COMBINED_COLUMNS.map(([, col]) => `${col} <> 0`).join(' OR ')})`,
          )
          .run(eventId).changes,
      );
    },

    /** @param {number} id @returns {boolean} */
    remove(id) {
      return Number(db.prepare('DELETE FROM participants WHERE id = ?').run(id).changes) > 0;
    },

    /**
     * Entries of this event that already have this car number (in this class, when numbers only
     * need to be unique per class). Numbers compare ignoring case and surrounding spaces.
     * @param {number} eventId
     * @param {string} carNumber
     * @param {{ className?: string, uniquePerClass?: boolean, excludeId?: number }} [options]
     * @returns {Participant[]}
     */
    withNumber(eventId, carNumber, { className = '', uniquePerClass = false, excludeId } = {}) {
      const where = ['event_id = ?', 'car_number = ? COLLATE NOCASE'];
      /** @type {(string | number)[]} */
      const params = [eventId, carNumber.trim()];
      if (uniquePerClass) {
        where.push('class_name = ? COLLATE NOCASE');
        params.push(className.trim());
      }
      if (excludeId !== undefined) {
        where.push('id <> ?');
        params.push(excludeId);
      }
      return db
        .prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY id`)
        .all(...params)
        .map((row) => /** @type {Participant} */ (toParticipant(row)));
    },

    /**
     * A member's events, newest first, with how each went (parity CA-12): the class and car they
     * ran, and the results the timing service keeps on the entry. Placeholder entries are left
     * out.
     * @param {number} memberId
     * @returns {MemberEventHistory[]}
     */
    historyOfMember(memberId) {
      return db
        .prepare(
          `SELECT e.id AS event_id, e.name, e.date, e.season_id, e.counts_for_points,
             p.id, p.class_name, p.car_number, p.is_fun, p.best_ms, p.best_pax_ms, p.total_runs,
             p.total_cones, p.rank_overall, p.rank_class, p.rank_pax, p.class_points_e3,
             p.pax_points_e3,
             (SELECT COUNT(*) FROM participants c
              WHERE c.event_id = p.event_id AND c.is_placeholder = 0
                AND ${CLASS_GROUP('c')} = ${CLASS_GROUP('p')}) AS class_size
           FROM participants p JOIN events e ON e.id = p.event_id
           WHERE p.member_id = ? AND p.is_placeholder = 0
           ORDER BY e.date DESC, e.id DESC`,
        )
        .all(memberId)
        .map((row) => ({
          eventId: Number(row.event_id),
          eventName: String(row.name),
          date: String(row.date),
          seasonId: Number(row.season_id),
          countsForPoints: Number(row.counts_for_points) === 1,
          participantId: Number(row.id),
          className: String(row.class_name),
          carNumber: String(row.car_number),
          isFun: Number(row.is_fun) === 1,
          classSize: Number(row.class_size),
          bestMs: Number(row.best_ms),
          bestPaxMs: Number(row.best_pax_ms),
          totalRuns: Number(row.total_runs),
          totalCones: Number(row.total_cones),
          rankOverall: Number(row.rank_overall),
          rankClass: Number(row.rank_class),
          rankPax: Number(row.rank_pax),
          classPointsE3: Number(row.class_points_e3),
          paxPointsE3: Number(row.pax_points_e3),
        }));
    },

    /**
     * The member's entry in this event, if they're registered.
     * @param {number} eventId
     * @param {number} memberId
     * @returns {Participant | null}
     */
    getByMember(eventId, memberId) {
      return toParticipant(
        db.prepare(`${SELECT} WHERE event_id = ? AND member_id = ?`).get(eventId, memberId),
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

/** @param {Record<string, any> | undefined} row @returns {Participant | null} */
function toParticipant(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    eventId: Number(row.event_id),
    memberId: row.member_id == null ? null : Number(row.member_id),
    firstName: row.first_name,
    lastName: row.last_name,
    carNumber: row.car_number,
    carYear: row.car_year == null ? null : Number(row.car_year),
    carMake: row.car_make,
    carModel: row.car_model,
    carColor: row.car_color,
    className: row.class_name,
    paxClass: row.pax_class,
    paxIndexE4: Number(row.pax_index_e4),
    isLadies: Boolean(row.is_ladies),
    isFun: Boolean(row.is_fun),
    runGroupId: row.run_group_id == null ? null : Number(row.run_group_id),
    checkedIn: Boolean(row.checked_in),
    teched: Boolean(row.teched),
    techNote: row.tech_note,
    paid: Boolean(row.paid),
    isRookie: Boolean(row.is_rookie),
    isPlaceholder: Boolean(row.is_placeholder),
    workerRole: row.worker_role,
    externalId: row.external_id,
    notes: row.notes,
    previousDayParticipantId:
      row.previous_day_participant_id == null ? null : Number(row.previous_day_participant_id),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    entryCode: formatEntryCode({
      eventId: Number(row.event_id),
      id: Number(row.id),
      createdAt: Number(row.created_at),
    }),
  };
}
