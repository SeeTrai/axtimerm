// SPDX-License-Identifier: AGPL-3.0-only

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
 * @property {number} createdAt
 * @property {number} updatedAt
 */

/**
 * Fields set at registration and changeable afterwards.
 * @typedef {Partial<Omit<Participant, 'id' | 'eventId' | 'createdAt' | 'updatedAt'>>} ParticipantFields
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

const SELECT = `SELECT id, event_id, ${COLUMNS.map(([, col]) => col).join(', ')}, created_at,
  updated_at FROM participants`;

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
     * Writes an entry's cached results. Only the timing service calls this.
     * @param {number} id
     * @param {import('../../domain/scoring/types.js').ParticipantResults} results
     */
    saveResults(id, results) {
      db.prepare(
        `UPDATE participants SET ${RESULT_COLUMNS.map(([, col]) => `${col} = ?`).join(', ')}
         WHERE id = ?`,
      ).run(...RESULT_COLUMNS.map(([key]) => results[key]), id);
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
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}
