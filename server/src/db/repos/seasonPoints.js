// SPDX-License-Identifier: AGPL-3.0-only
// What the season standings are built from (phase-07 P7.2): each counting event of a season and
// the points its entries earned, read straight from the participants the timing service keeps
// scored. There is no separate copy of the points to keep in step (rm's stored boards went stale
// whenever an event was corrected; rm-findings §2).

/**
 * @param {import('../sqlite.js').Db} db
 */
export function seasonPointsRepo(db) {
  return {
    /**
     * The season's events that count for points, in season order.
     * @param {number} seasonId
     * @returns {{ id: number, date: string, name: string }[]}
     */
    countingEvents(seasonId) {
      return db
        .prepare(
          `SELECT id, date, name FROM events WHERE season_id = ? AND counts_for_points = 1
           ORDER BY date, id`,
        )
        .all(seasonId)
        .map((row) => ({ id: Number(row.id), date: String(row.date), name: String(row.name) }));
    },

    /**
     * Every entry of the season's counting events with its points and places.
     * @param {number} seasonId
     * @returns {import('../../domain/points/standings.js').PointsRow[]}
     */
    pointsRows(seasonId) {
      return db
        .prepare(
          `SELECT p.event_id, p.member_id, p.first_name, p.last_name, p.class_name, p.pax_class,
             p.is_fun, p.is_ladies, p.is_rookie, p.class_points_e3, p.pax_points_e3, p.rank_class,
             p.rank_pax
           FROM participants p JOIN events e ON e.id = p.event_id
           WHERE e.season_id = ? AND e.counts_for_points = 1
           ORDER BY p.event_id, p.id`,
        )
        .all(seasonId)
        .map((row) => ({
          eventId: Number(row.event_id),
          memberId: row.member_id == null ? null : Number(row.member_id),
          name: `${row.first_name} ${row.last_name}`.trim(),
          className: String(row.class_name),
          paxClass: String(row.pax_class),
          isFun: Number(row.is_fun) === 1,
          classPointsE3: Number(row.class_points_e3),
          paxPointsE3: Number(row.pax_points_e3),
          classPlace: Number(row.rank_class),
          paxPlace: Number(row.rank_pax),
          isLadies: Number(row.is_ladies) === 1,
          isRookie: Number(row.is_rookie) === 1,
        }));
    },

    /**
     * The members entered in one event, for their season ranks.
     * @param {number} eventId
     * @returns {{ participantId: number, memberId: number, className: string, paxClass: string, isFun: boolean }[]}
     */
    eventMembers(eventId) {
      return db
        .prepare(
          `SELECT id, member_id, class_name, pax_class, is_fun FROM participants
           WHERE event_id = ? AND member_id IS NOT NULL ORDER BY id`,
        )
        .all(eventId)
        .map((row) => ({
          participantId: Number(row.id),
          memberId: Number(row.member_id),
          className: String(row.class_name),
          paxClass: String(row.pax_class),
          isFun: Number(row.is_fun) === 1,
        }));
    },

    /**
     * Recounts every member's events attended and runs (rm's member totals) for one club.
     * @param {number} clubId
     * @returns {number} Members updated.
     */
    refreshMemberTotals(clubId) {
      return Number(
        db
          .prepare(
            `UPDATE members SET
               total_events = (SELECT COUNT(DISTINCT p.event_id) FROM participants p
                               WHERE p.member_id = members.id),
               total_runs = (SELECT COALESCE(SUM(p.total_runs), 0) FROM participants p
                             WHERE p.member_id = members.id)
             WHERE club_id = ?`,
          )
          .run(clubId).changes,
      );
    },
  };
}
