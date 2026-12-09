// SPDX-License-Identifier: AGPL-3.0-only

/**
 * @typedef {import('../../domain/classes/validate.js').ClassDef & { id: number, sortOrder: number }} SeasonClass
 */

const COLUMNS = `id, name, pax_class, pax_index_e4, category, description, is_ladies, is_stock,
  is_fun, include_in_points, sort_order`;

/** @param {import('../sqlite.js').Db} db */
export function seasonClassesRepo(db) {
  return {
    /** @param {number} seasonId @returns {SeasonClass[]} In display order. */
    list(seasonId) {
      return db
        .prepare(
          `SELECT ${COLUMNS} FROM season_classes WHERE season_id = ? ORDER BY sort_order, id`,
        )
        .all(seasonId)
        .map(toClass);
    },

    /**
     * Replace the whole class list in one transaction; list order becomes the display order.
     * Editing the list as a whole keeps PAX groupings consistent (a class and its group change
     * together). Build the list with `normalizeClassList` and check it with `validateClasses` first.
     * @param {number} seasonId
     * @param {readonly import('../../domain/classes/validate.js').ClassDef[]} classes
     * @returns {SeasonClass[]}
     */
    replaceAll(seasonId, classes) {
      return db.transaction(() => {
        db.prepare('DELETE FROM season_classes WHERE season_id = ?').run(seasonId);
        const insert = db.prepare(
          `INSERT INTO season_classes (season_id, name, pax_class, pax_index_e4, category,
             description, is_ladies, is_stock, is_fun, include_in_points, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        classes.forEach((cls, i) => {
          insert.run(
            seasonId,
            cls.name,
            cls.paxClass,
            cls.paxIndexE4,
            cls.category,
            cls.description,
            cls.isLadies ? 1 : 0,
            cls.isStock ? 1 : 0,
            cls.isFun ? 1 : 0,
            cls.includeInPoints ? 1 : 0,
            i,
          );
        });
        return this.list(seasonId);
      });
    },
  };
}

/** @param {Record<string, any>} row @returns {SeasonClass} */
function toClass(row) {
  return {
    id: Number(row.id),
    name: row.name,
    paxClass: row.pax_class,
    paxIndexE4: Number(row.pax_index_e4),
    category: row.category,
    description: row.description,
    isLadies: Boolean(row.is_ladies),
    isStock: Boolean(row.is_stock),
    isFun: Boolean(row.is_fun),
    includeInPoints: Boolean(row.include_in_points),
    sortOrder: Number(row.sort_order),
  };
}
