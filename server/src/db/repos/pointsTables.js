// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Points by finishing position for one season: `class[0]` is first place's class points.
 * @typedef {{ class: number[], pax: number[] }} PointsTables
 */

/** @param {import('../sqlite.js').Db} db */
export function pointsTablesRepo(db) {
  return {
    /** @param {number} seasonId @returns {PointsTables} */
    get(seasonId) {
      /** @type {PointsTables} */
      const tables = { class: [], pax: [] };
      const rows = db
        .prepare(
          `SELECT board, points FROM season_points_table WHERE season_id = ?
           ORDER BY board, position`,
        )
        .all(seasonId);
      for (const row of rows)
        tables[/** @type {'class' | 'pax'} */ (row.board)].push(Number(row.points));
      return tables;
    },

    /**
     * Replace both tables in one transaction.
     * @param {number} seasonId
     * @param {PointsTables} tables
     * @returns {PointsTables}
     */
    replace(seasonId, tables) {
      return db.transaction(() => {
        db.prepare('DELETE FROM season_points_table WHERE season_id = ?').run(seasonId);
        const insert = db.prepare(
          'INSERT INTO season_points_table (season_id, board, position, points) VALUES (?, ?, ?, ?)',
        );
        for (const board of /** @type {const} */ (['class', 'pax'])) {
          tables[board].forEach((points, i) => {
            insert.run(seasonId, board, i + 1, points);
          });
        }
        return this.get(seasonId);
      });
    },
  };
}
