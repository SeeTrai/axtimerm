// SPDX-License-Identifier: AGPL-3.0-only
// Season points (phase-07 P7.2): standings computed on request from the points the timing
// service already keeps on every entry, and a season recalculation that rescores each event
// and recounts the members' totals.
import { eventsRepo } from '../db/repos/events.js';
import { multiDayRepo } from '../db/repos/multiDay.js';
import { pointsTablesRepo } from '../db/repos/pointsTables.js';
import { seasonPointsRepo } from '../db/repos/seasonPoints.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import { computeStandings } from '../domain/points/standings.js';
import { combinedPointsE3 } from '../domain/scoring/combined.js';
import { classGroupOf } from '../domain/scoring/rankings.js';
import { createCombiner } from './combined.js';

/** @typedef {import('../domain/points/standings.js').Standings} Standings */
/** @typedef {{ id: number, date: string, name: string }} CountingEvent */

/**
 * The counting events up to and including `asOf` (all of them without it). An event that doesn't
 * count itself still cuts the season at its place in it.
 * @param {CountingEvent[]} events In season order.
 * @param {{ id: number, date: string } | undefined} asOf
 */
function eventsUpTo(events, asOf) {
  if (!asOf) return events;
  return events.filter((e) => e.date < asOf.date || (e.date === asOf.date && e.id <= asOf.id));
}

/**
 * Season ranks for one entry, or null when the entry isn't on either board.
 * @typedef {object} SeasonRank
 * @property {number} participantId
 * @property {string} classKey
 * @property {number | null} classRank
 * @property {number} classTotalE3 Total with drops.
 * @property {number | null} paxRank
 * @property {number} paxTotalE3
 * @property {number | null} ladiesRank
 * @property {boolean} ladiesQualified
 * @property {number | null} rookieRank
 * @property {boolean} rookieQualified
 * @property {boolean} classQualified Qualification can differ by board (a class change
 *   mid-season splits the class entries but not the PAX one).
 * @property {boolean} paxQualified
 */

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 */
export function createPointsService({ db }) {
  const seasons = seasonsRepo(db);
  const events = eventsRepo(db);
  const points = seasonPointsRepo(db);
  const tables = pointsTablesRepo(db);
  const multiDay = multiDayRepo(db);
  const combiner = createCombiner({ db });

  /**
   * The season's counting events and their points rows, with each multi-day event scored once
   * where it takes its points from the combined results (phase-14 P14.6, the default): only the
   * last day is a points event, named after the whole event, and its rows are the combined board
   * (drivers of earlier days who didn't come back included) with points from combined places.
   * The other days don't count, whatever their own setting; the last day's setting decides.
   * @param {number} seasonId
   * @param {{ clubId: number }} season
   */
  function counting(seasonId, season) {
    let list = points.countingEvents(seasonId);
    /** @type {() => import('../domain/points/standings.js').PointsRow[]} */
    let rowsOf = () => points.pointsRows(seasonId);
    const combinedGroups = multiDay
      .listByClub(season.clubId)
      .filter((g) => g.seasonId === seasonId && g.pointsFrom === 'combined' && g.days.length > 1);
    if (combinedGroups.length === 0) return { list, rowsOf };
    const dayIds = new Set(combinedGroups.flatMap((g) => g.days.map((d) => d.eventId)));
    const lastDays = new Map(
      combinedGroups.map((g) => [/** @type {number} */ (g.days.at(-1)?.eventId), g]),
    );
    list = list
      .filter((e) => !dayIds.has(e.id) || lastDays.has(e.id))
      .map((e) => ({ ...e, name: lastDays.get(e.id)?.name ?? e.name }));
    const counted = new Set(list.map((e) => e.id));
    const rules = seasonRules(seasonId);
    rowsOf = () => [
      ...points.pointsRows(seasonId).filter((r) => !dayIds.has(r.eventId)),
      ...[...lastDays.keys()]
        .filter((id) => counted.has(id))
        .flatMap((id) => combinedRows(id, rules)),
    ];
    return { list, rowsOf };
  }

  /** @param {number} seasonId */
  function seasonRules(seasonId) {
    const season = seasons.getById(seasonId);
    const t = tables.get(seasonId);
    return {
      classPoints: t.class,
      paxPoints: t.pax,
      classMethod: season?.classPointsMethod ?? 'table',
      minClassPoints: season?.minClassPoints ?? 0,
      minPaxPoints: season?.minPaxPoints ?? 0,
    };
  }

  /**
   * The combined board of a last day as points rows.
   * @param {number} eventId
   * @param {import('../domain/scoring/types.js').SeasonRules} rules
   * @returns {import('../domain/points/standings.js').PointsRow[]}
   */
  function combinedRows(eventId, rules) {
    const event = events.getById(eventId);
    const board = event ? combiner.board(event, { withMembers: true }) : null;
    if (!board) return [];
    const earned = combinedPointsE3(board.lines, rules);
    return board.lines.map((l) => {
      const line = /** @type {typeof l & { memberId: number | null, isRookie: boolean }} */ (l);
      return {
        eventId,
        memberId: line.memberId,
        name: `${l.firstName} ${l.lastName}`.trim(),
        className: l.className,
        paxClass: l.paxClass,
        isFun: l.isFun,
        classPointsE3: earned.get(l.id)?.classPointsE3 ?? 0,
        paxPointsE3: earned.get(l.id)?.paxPointsE3 ?? 0,
        classPlace: l.rankCombinedClass,
        paxPlace: l.rankCombinedPax,
        isLadies: l.isLadies,
        isRookie: line.isRookie,
      };
    });
  }

  return {
    /**
     * The season's counting events, in season order, up to `asOf` when given.
     * @param {number} seasonId
     * @param {{ asOf?: { id: number, date: string } }} [options]
     * @returns {CountingEvent[]}
     */
    events(seasonId, { asOf } = {}) {
      const season = seasons.getById(seasonId);
      if (!season) return [];
      return eventsUpTo(counting(seasonId, season).list, asOf);
    },

    /**
     * A season's class and PAX standings, or null for an unknown season. Built fresh on every
     * call: a 1,500-entry season takes about 5 ms on a laptop. With `asOf`, the standings as
     * they were after that event (later events left out).
     * @param {number} seasonId
     * @param {{ asOf?: { id: number, date: string } }} [options]
     * @returns {Standings | null}
     */
    standings(seasonId, { asOf } = {}) {
      const season = seasons.getById(seasonId);
      if (!season) return null;
      const { list, rowsOf } = counting(seasonId, season);
      const events = eventsUpTo(list, asOf);
      const ids = new Set(events.map((e) => e.id));
      return computeStandings({
        events,
        rows: rowsOf().filter((r) => ids.has(r.eventId)),
        // The ladies and rookie boards place drivers among themselves with the PAX table.
        season: { ...season, paxPoints: tables.get(seasonId).pax },
      });
    },

    /**
     * Every member entered in the event, with their season ranks as of that event (the event's
     * live points included). Entries on neither board (FUN classes, no points yet) are left out.
     * @param {{ id: number, date: string, seasonId: number }} event
     * @returns {SeasonRank[]}
     */
    eventRanks(event) {
      const standings = this.standings(event.seasonId, { asOf: event });
      if (!standings) return [];
      const classBy = new Map(standings.class.map((e) => [`${e.memberId}\u0000${e.classKey}`, e]));
      const paxBy = new Map(standings.pax.map((e) => [e.memberId, e]));
      const ladiesBy = new Map(standings.ladies.map((e) => [e.memberId, e]));
      const rookieBy = new Map(standings.rookie.map((e) => [e.memberId, e]));
      return points.eventMembers(event.id).flatMap((p) => {
        const classKey = classGroupOf(p);
        const inClass = p.isFun ? undefined : classBy.get(`${p.memberId}\u0000${classKey}`);
        const inPax = p.isFun ? undefined : paxBy.get(p.memberId);
        const inLadies = p.isFun ? undefined : ladiesBy.get(p.memberId);
        const inRookie = p.isFun ? undefined : rookieBy.get(p.memberId);
        if (!inClass && !inPax) return [];
        return [
          {
            participantId: p.participantId,
            classKey,
            classRank: inClass?.rank ?? null,
            classTotalE3: inClass?.totalWithDropsE3 ?? 0,
            paxRank: inPax?.rank ?? null,
            paxTotalE3: inPax?.totalWithDropsE3 ?? 0,
            ladiesRank: inLadies?.rank ?? null,
            ladiesQualified: inLadies?.qualified ?? false,
            rookieRank: inRookie?.rank ?? null,
            rookieQualified: inRookie?.qualified ?? false,
            classQualified: inClass?.qualified ?? false,
            paxQualified: inPax?.qualified ?? false,
          },
        ];
      });
    },

    /**
     * Rescores every event of the season (so new points tables or season settings reach every
     * entry), then recounts the club's member totals. Running it twice changes nothing more.
     * Events whose results are settled keep them.
     * @param {number} seasonId
     * @param {object} deps
     * @param {ReturnType<typeof import('./timing.js').createTimingService>} deps.timing
     * @param {string | null} deps.actor
     * @returns {{ events: number, settled: number, members: number } | null} Null for an unknown season.
     */
    recalcSeason(seasonId, { timing, actor }) {
      const season = seasons.getById(seasonId);
      if (!season) return null;
      const all = events.listByClub(season.clubId, { seasonId });
      const list = all.filter((e) => !e.resultsSettled);
      for (const event of list) timing.apply(event.id, 'recalc', {}, { actor });
      const members = points.refreshMemberTotals(season.clubId);
      return { events: list.length, settled: all.length - list.length, members };
    },
  };
}
