// SPDX-License-Identifier: AGPL-3.0-only

// What the season standings sender (live L14) reads: which seasons have a published event, and
// the live ids of a season's events. See conversion/sync-protocol.md "Season standings".

/** @param {import('../sqlite.js').Db} db */
export function syncStandingsRepo(db) {
  return {
    /**
     * Seasons of clubs with a key that hold at least one published event (sent or paused: a
     * paused event stays on the live server).
     * @returns {{ seasonId: number, clubId: number, year: number }[]}
     */
    publishedSeasons() {
      return db
        .prepare(
          `SELECT DISTINCT s.id, s.club_id, s.year FROM sync_state st
           JOIN events e ON e.id = st.event_id
           JOIN seasons s ON s.id = e.season_id
           JOIN sync_clubs c ON c.club_id = s.club_id
           ORDER BY s.club_id, s.year`,
        )
        .all()
        .map((r) => ({ seasonId: Number(r.id), clubId: Number(r.club_id), year: Number(r.year) }));
    },

    /**
     * Each event of a season with its number and live id (null when not published).
     * @param {number} seasonId
     * @returns {Map<number, { eventNumber: number, liveId: string | null }>}
     */
    seasonEvents(seasonId) {
      const rows = db
        .prepare(
          `SELECT e.id, e.event_number, st.live_id FROM events e
           LEFT JOIN sync_state st ON st.event_id = e.id
           WHERE e.season_id = ?`,
        )
        .all(seasonId);
      return new Map(
        rows.map((r) => [
          Number(r.id),
          {
            eventNumber: Number(r.event_number),
            liveId: r.live_id === null ? null : String(r.live_id),
          },
        ]),
      );
    },
  };
}
