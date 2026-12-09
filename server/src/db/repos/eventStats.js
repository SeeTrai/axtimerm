// SPDX-License-Identifier: AGPL-3.0-only

// The TTOD block (`eventStats` from domain/scoring), rewritten with every rescore (P4B.2).

/** @typedef {import('../../domain/scoring/stats.js').EventStats} EventStats */

/** @param {import('../sqlite.js').Db} db */
export function eventStatsRepo(db) {
  return {
    /** @param {number} eventId @returns {EventStats | null} */
    get(eventId) {
      const row = db.prepare('SELECT stats_json FROM event_stats WHERE event_id = ?').get(eventId);
      return row ? JSON.parse(String(row.stats_json)) : null;
    },

    /** @param {number} eventId @param {EventStats} stats */
    save(eventId, stats) {
      db.prepare(
        `INSERT INTO event_stats (event_id, stats_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (event_id) DO UPDATE SET stats_json = excluded.stats_json,
           updated_at = excluded.updated_at`,
      ).run(eventId, JSON.stringify(stats), db.clock());
    },
  };
}
