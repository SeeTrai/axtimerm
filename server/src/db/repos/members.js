// SPDX-License-Identifier: AGPL-3.0-only
import { emptyContact } from '../../domain/members/merge.js';
import { memberCarsRepo } from './memberCars.js';

/**
 * @typedef {import('../../domain/members/merge.js').MergeableMember & {
 *   clubId: number, createdAt: number, updatedAt: number
 * }} Member
 */

/**
 * Fields that can be set on create and update (everything except ids, totals and timestamps).
 * @typedef {Omit<Member, 'id' | 'clubId' | 'totalEvents' | 'totalRuns' | 'createdAt' | 'updatedAt'>} MemberFields
 */

/** camelCase field → column, for the plain columns. */
const COLUMNS = /** @type {const} */ ([
  ['firstName', 'first_name'],
  ['lastName', 'last_name'],
  ['clubMemberNo', 'club_member_no'],
  ['isMember', 'is_member'],
  ['membershipExpiresOn', 'membership_expires_on'],
  ['dedicatedNumber', 'dedicated_number'],
  ['dedicatedClass', 'dedicated_class'],
  ['lastClass', 'last_class'],
  ['email', 'email'],
  ['region', 'region'],
  ['msrId', 'msr_id'],
]);

const SELECT = `SELECT id, club_id, ${COLUMNS.map(([, col]) => col).join(', ')}, contact_json,
  total_events, total_runs, created_at, updated_at FROM members`;

/** @param {unknown} value */
const toDb = (value) =>
  /** @type {import('node:sqlite').SQLInputValue} */ (
    typeof value === 'boolean' ? (value ? 1 : 0) : value
  );

/** Escape LIKE wildcards so a search for "50%" means the text "50%". */
const likeEscape = (/** @type {string} */ text) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/** @param {import('../sqlite.js').Db} db */
export function membersRepo(db) {
  const cars = memberCarsRepo(db);

  /** @param {Record<string, any> | undefined} row @returns {Member | null} */
  function toMember(row) {
    if (!row) return null;
    return {
      id: Number(row.id),
      clubId: Number(row.club_id),
      firstName: row.first_name,
      lastName: row.last_name,
      clubMemberNo: row.club_member_no,
      isMember: Boolean(row.is_member),
      membershipExpiresOn: row.membership_expires_on ?? null,
      dedicatedNumber: row.dedicated_number,
      dedicatedClass: row.dedicated_class,
      lastClass: row.last_class,
      email: row.email,
      region: row.region,
      msrId: row.msr_id,
      contact: { ...emptyContact(), ...JSON.parse(row.contact_json) },
      cars: cars.list(Number(row.id)),
      totalEvents: Number(row.total_events),
      totalRuns: Number(row.total_runs),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  return {
    /**
     * @param {{ clubId: number } & Partial<MemberFields> & { firstName: string, lastName: string }} member
     * @returns {Member}
     */
    create({ clubId, contact, cars: carList, ...fields }) {
      return db.transaction(() => {
        const now = db.clock();
        const given = COLUMNS.filter(([key]) => /** @type {any} */ (fields)[key] !== undefined);
        const { lastInsertRowid } = db
          .prepare(
            `INSERT INTO members (club_id, contact_json, created_at, updated_at${given
              .map(([, col]) => `, ${col}`)
              .join('')}) VALUES (?, ?, ?, ?${', ?'.repeat(given.length)})`,
          )
          .run(
            clubId,
            JSON.stringify(contact ?? emptyContact()),
            now,
            now,
            ...given.map(([key]) => toDb(/** @type {any} */ (fields)[key])),
          );
        const id = Number(lastInsertRowid);
        if (carList) cars.replaceAll(id, carList);
        return /** @type {Member} */ (this.getById(id));
      });
    },

    /** @param {number} id @returns {Member | null} */
    getById(id) {
      return toMember(db.prepare(`${SELECT} WHERE id = ?`).get(id));
    },

    /**
     * Change fields; undefined ones keep their value. `cars` replaces the whole list.
     * @param {number} id
     * @param {Partial<MemberFields> & { totalEvents?: number, totalRuns?: number }} changes
     * @returns {Member | null}
     */
    update(id, { contact, cars: carList, totalEvents, totalRuns, ...fields }) {
      return db.transaction(() => {
        const pairs = COLUMNS.filter(([key]) => /** @type {any} */ (fields)[key] !== undefined).map(
          ([key, col]) => [col, toDb(/** @type {any} */ (fields)[key])],
        );
        if (contact !== undefined) pairs.push(['contact_json', JSON.stringify(contact)]);
        if (totalEvents !== undefined) pairs.push(['total_events', totalEvents]);
        if (totalRuns !== undefined) pairs.push(['total_runs', totalRuns]);
        pairs.push(['updated_at', db.clock()]);
        const { changes } = db
          .prepare(
            `UPDATE members SET ${pairs.map(([col]) => `${col} = ?`).join(', ')} WHERE id = ?`,
          )
          .run(...pairs.map(([, value]) => /** @type {any} */ (value)), id);
        if (Number(changes) === 0) return null;
        if (carList) cars.replaceAll(id, carList);
        return this.getById(id);
      });
    },

    /** @param {number} id @returns {boolean} */
    remove(id) {
      return Number(db.prepare('DELETE FROM members WHERE id = ?').run(id).changes) > 0;
    },

    /**
     * Find members by name, car number or club member number. Every word must match one of them
     * (so "jo smi" finds Jo Smith). Sorted by last then first name.
     * @param {number} clubId
     * @param {{ q?: string, limit?: number, offset?: number }} [options]
     * @returns {{ items: Member[], total: number }}
     */
    search(clubId, { q = '', limit = 50, offset = 0 } = {}) {
      // Every word counts; repeats add nothing. The API caps q at 100 characters, so this stays small.
      const terms = [...new Set(q.trim().split(/\s+/).filter(Boolean))];
      const where = ['club_id = ?'];
      /** @type {(string | number)[]} */
      const params = [clubId];
      for (const term of terms) {
        where.push(`(first_name LIKE ? ESCAPE '\\' OR last_name LIKE ? ESCAPE '\\'
          OR dedicated_number = ? OR club_member_no = ? OR email = ?)`);
        const like = `${likeEscape(term)}%`;
        params.push(like, like, term, term, term);
      }
      const clause = where.join(' AND ');
      const total = Number(
        db.prepare(`SELECT COUNT(*) AS n FROM members WHERE ${clause}`).get(...params)?.n ?? 0,
      );
      const items = db
        .prepare(
          `${SELECT} WHERE ${clause}
           ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE, id LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset)
        .map((row) => /** @type {Member} */ (toMember(row)));
      return { items, total };
    },

    /**
     * Members who already have this dedicated car number. When the club only needs numbers to be
     * unique within a class, only members of that class count.
     * @param {number} clubId
     * @param {string} number
     * @param {{ className?: string, uniquePerClass?: boolean, exceptId?: number }} [options]
     * @returns {{ id: number, firstName: string, lastName: string, dedicatedClass: string }[]}
     */
    numberInUse(clubId, number, { className = '', uniquePerClass = false, exceptId } = {}) {
      const where = ['club_id = ?', 'dedicated_number = ? COLLATE NOCASE'];
      /** @type {(string | number)[]} */
      const params = [clubId, number.trim()];
      if (uniquePerClass) {
        where.push('dedicated_class = ? COLLATE NOCASE');
        params.push(className.trim());
      }
      if (exceptId !== undefined) {
        where.push('id <> ?');
        params.push(exceptId);
      }
      return db
        .prepare(
          `SELECT id, first_name, last_name, dedicated_class FROM members WHERE ${where.join(' AND ')}
           ORDER BY last_name, first_name`,
        )
        .all(...params)
        .map((row) => ({
          id: Number(row.id),
          firstName: String(row.first_name),
          lastName: String(row.last_name),
          dedicatedClass: String(row.dedicated_class),
        }));
    },

    /**
     * Every member of a club, sorted by name (for export).
     * @param {number} clubId
     * @returns {Member[]}
     */
    listAll(clubId) {
      return db
        .prepare(
          `${SELECT} WHERE club_id = ? ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE, id`,
        )
        .all(clubId)
        .map((row) => /** @type {Member} */ (toMember(row)));
    },
  };
}
