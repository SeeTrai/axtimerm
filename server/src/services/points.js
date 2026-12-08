// SPDX-License-Identifier: GPL-3.0-only
// Season points (phase-07 P7.2): standings computed on request from the points the timing
// service already keeps on every entry, and a season recalculation that rescores each event
// and recounts the members' totals.
import { eventsRepo } from '../db/repos/events.js';
import { seasonPointsRepo } from '../db/repos/seasonPoints.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import { computeStandings } from '../domain/points/standings.js';

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 */
export function createPointsService({ db }) {
  const seasons = seasonsRepo(db);
  const events = eventsRepo(db);
  const points = seasonPointsRepo(db);

  return {
    /**
     * A season's class and PAX standings, or null for an unknown season. Built fresh on every
     * call: a 1,500-entry season takes about 5 ms on a laptop.
     * @param {number} seasonId
     * @returns {import('../domain/points/standings.js').Standings | null}
     */
    standings(seasonId) {
      const season = seasons.getById(seasonId);
      if (!season) return null;
      return computeStandings({
        events: points.countingEvents(seasonId),
        rows: points.pointsRows(seasonId),
        season,
      });
    },

    /**
     * Rescores every event of the season (so new points tables or season settings reach every
     * entry), then recounts the club's member totals. Running it twice changes nothing more.
     * @param {number} seasonId
     * @param {object} deps
     * @param {ReturnType<typeof import('./timing.js').createTimingService>} deps.timing
     * @param {string | null} deps.actor
     * @returns {{ events: number, members: number } | null} Null for an unknown season.
     */
    recalcSeason(seasonId, { timing, actor }) {
      const season = seasons.getById(seasonId);
      if (!season) return null;
      const list = events.listByClub(season.clubId, { seasonId });
      for (const event of list) timing.apply(event.id, 'recalc', {}, { actor });
      const members = points.refreshMemberTotals(season.clubId);
      return { events: list.length, members };
    },
  };
}
