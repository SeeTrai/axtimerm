// SPDX-License-Identifier: AGPL-3.0-only

// Season standings for class and PAX (phase-07 P7.1; rm's lib/leaderboard2.js). Pure: the caller
// passes the counting events and the points each member earned in them.
//
// Rules, as rm did unless noted:
// - Only members score (a participant linked to a member), and never in a FUN class. rm spotted
//   FUN by "fun" in the class name; here it is the class's FUN flag.
// - Class board: one entry per member and class group (the PAX class when the class has one,
//   else the class), so a driver who changes class has two entries. PAX board: one per member.
// - Total with drops: only the best N events count when the season sets a maximum. rm summed
//   nothing at all when the maximum was 0, so every total was 0; 0 means "every event" here
//   (rm-findings.md §2).
// - Ranking: by total with drops, highest first; equal totals share a place and the next place
//   follows on (dense: 1, 1, 2). The season picks how ties are handled (Chris, 2026-12-07):
//   - 'rm' (rm's rule, the default): tied drivers share the place; in class standings the one
//     with fewer events is listed first. rm left other ties in whatever order its sort produced;
//     here they go by name.
//   - 'finishes': ties are broken by countback over the events that make the total: most event
//     wins, then most 2nd places, and so on (places as in the event's class or PAX results).
//     Drivers still tied share the place.
// - Events to qualify: rm passed it along and never used it. Drivers below it are listed,
//   marked, and ranked after every qualified driver.
// - Prior rank: the place after the previous counting event (null for a driver new this event).
// - A member entered twice in one event in the same class group (two cars) counts once, with
//   the better result. rm added both, counting the event twice.
// - Ladies and rookie boards (new in RM 3, Chris 2026-12-08; rm had neither): PAX boards for the
//   entries flagged ladies (from their class) or rookie at each event. Each event is re-placed
//   among those entries only, in their PAX order (so PAX ties stay ties), and points come from
//   the season's PAX points table for that place. Everything else is as on the PAX board.

import { classGroupOf, tablePointsE3 } from '../scoring/rankings.js';

/**
 * @typedef {object} StandingsEvent A counting event of the season.
 * @property {number} id
 * @property {string} date YYYY-MM-DD; events count in date order (then id).
 */

/**
 * @typedef {object} PointsRow What one participant earned at one event.
 * @property {number} eventId
 * @property {number | null} memberId Null for a driver who isn't a member: never scores.
 * @property {string} name The driver's name as entered at that event.
 * @property {string} className
 * @property {string} paxClass
 * @property {boolean} isFun
 * @property {number} classPointsE3 Points × 1000.
 * @property {number} paxPointsE3
 * @property {number} [classPlace] Place in the event's class results (0 or missing = none).
 * @property {number} [paxPlace] Place in the event's PAX results.
 * @property {boolean} [isLadies] In a ladies class at that event (ladies board).
 * @property {boolean} [isRookie] Registered as a rookie at that event (rookie board).
 */

/**
 * @typedef {object} StandingsSeason
 * @property {number} classMaxEvents Best N events count for class points (0 = all).
 * @property {number} paxMaxEvents
 * @property {number} eventsToQualify 0 = no minimum.
 * @property {TieRule} [standingsTieRule] Default 'rm'. Same name as the season's setting.
 * @property {readonly number[]} [paxPoints] PAX points table, for the ladies and rookie boards.
 * @property {number} [minPaxPoints] Points past the end of the PAX table.
 */

/** @typedef {'rm' | 'finishes'} TieRule */

/**
 * @typedef {object} StandingsEntry
 * @property {number} memberId
 * @property {string} name The name at the member's latest event on this board.
 * @property {string} classKey The class group (class board) or '' (PAX board).
 * @property {Record<number, number>} perEventE3 Points by event id, for events attended.
 * @property {number[]} droppedEventIds Attended events left out of the total with drops.
 * @property {number} totalE3 Every event's points.
 * @property {number} totalWithDropsE3 The best N events' points.
 * @property {number} eventCount
 * @property {boolean} qualified
 * @property {number} rank 1 = first, within the class group on the class board.
 * @property {number | null} priorRank The rank after the previous counting event.
 * @property {number | null} rankChange priorRank − rank: positive moved up, negative down.
 */

/**
 * @typedef {object} Standings
 * @property {number[]} eventIds The counting events, in season order.
 * @property {StandingsEntry[]} class Grouped by class key (in name order), each group in rank order.
 * @property {StandingsEntry[]} pax In rank order.
 * @property {StandingsEntry[]} ladies In rank order.
 * @property {StandingsEntry[]} rookie In rank order.
 */

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * The counting events in season order.
 * @param {readonly StandingsEvent[]} events
 */
export const seasonOrder = (events) =>
  [...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));

/**
 * The events whose points make the total: the best `max` (all when `max` is 0). Equal points
 * keep the earlier event.
 * @param {readonly { eventId: number, pointsE3: number }[]} attended In season order.
 * @param {number} max
 * @returns {Set<number>} Event ids that count.
 */
export function countedEvents(attended, max) {
  if (max <= 0 || attended.length <= max) return new Set(attended.map((a) => a.eventId));
  const best = attended
    .map((a, order) => ({ ...a, order }))
    .sort((a, b) => b.pointsE3 - a.pointsE3 || a.order - b.order)
    .slice(0, max);
  return new Set(best.map((a) => a.eventId));
}

/**
 * @typedef {{ memberId: number, name: string, classKey: string,
 *   attended: { eventId: number, pointsE3: number, place: number }[] }} Tally
 */

/** A real place beats none, and a lower place beats a higher one. */
const better = (/** @type {number} */ place, /** @type {number} */ than) =>
  place > 0 && (than < 1 || place < than);

/**
 * One board's entries before ranking.
 * @param {readonly PointsRow[]} rows Only rows of the events to include.
 * @param {readonly number[]} eventIds In season order.
 * @param {'class' | 'pax'} board
 * @returns {Tally[]}
 */
function tally(rows, eventIds, board) {
  const order = new Map(eventIds.map((id, i) => [id, i]));
  /** @type {Map<string, Tally>} */
  const byKey = new Map();
  const sorted = rows
    .filter((r) => r.memberId !== null && !r.isFun && order.has(r.eventId))
    .sort(
      (a, b) =>
        /** @type {number} */ (order.get(a.eventId)) - /** @type {number} */ (order.get(b.eventId)),
    );
  for (const r of sorted) {
    const memberId = /** @type {number} */ (r.memberId);
    const classKey = board === 'class' ? classGroupOf(r) : '';
    const key = `${memberId}\u0000${classKey}`;
    let t = byKey.get(key);
    if (!t) {
      t = { memberId, name: r.name, classKey, attended: [] };
      byKey.set(key, t);
    }
    t.name = r.name;
    const pointsE3 = board === 'class' ? r.classPointsE3 : r.paxPointsE3;
    const place = (board === 'class' ? r.classPlace : r.paxPlace) ?? 0;
    const same = t.attended.find((a) => a.eventId === r.eventId);
    // A member entered twice in one event (two cars): keep their better result.
    if (!same) t.attended.push({ eventId: r.eventId, pointsE3, place });
    else if (pointsE3 > same.pointsE3 || (pointsE3 === same.pointsE3 && better(place, same.place)))
      Object.assign(same, { pointsE3, place });
  }
  return [...byKey.values()];
}

/**
 * How many times a driver finished in each place: index 0 counts wins, 1 second places, ...
 * @param {readonly number[]} places Places in the counted events (0 = none).
 * @returns {number[]}
 */
export function finishCounts(places) {
  /** @type {number[]} */
  const counts = [];
  for (const place of places) {
    if (place < 1) continue;
    while (counts.length < place) counts.push(0);
    counts[place - 1]++;
  }
  return counts;
}

/**
 * Countback: negative when `a` has the better finishes (more wins, then more 2nds, ...).
 * @param {readonly number[]} a From finishCounts.
 * @param {readonly number[]} b
 */
export function compareFinishes(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (b[i] ?? 0) - (a[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * @typedef {Omit<StandingsEntry, 'rank' | 'priorRank' | 'rankChange'> & { finishes: number[] }}
 *   Unranked
 */

/**
 * Ranks one group of entries (a class, or the PAX board): qualified first, then by total with
 * drops; equal totals share a dense place unless the tie rule breaks them. Returns the entries
 * in rank order.
 * @param {Unranked[]} group
 * @param {'class' | 'pax'} board
 * @param {TieRule} tieRule
 * @returns {(Omit<StandingsEntry, 'priorRank' | 'rankChange'>)[]}
 */
function rankGroup(group, board, tieRule) {
  /** @param {Unranked} a @param {Unranked} b */
  const tied = (a, b) =>
    Number(b.qualified) - Number(a.qualified) ||
    b.totalWithDropsE3 - a.totalWithDropsE3 ||
    (tieRule === 'finishes' ? compareFinishes(a.finishes, b.finishes) : 0);
  const sorted = [...group].sort(
    (a, b) =>
      tied(a, b) ||
      (tieRule === 'rm' && board === 'class' ? a.eventCount - b.eventCount : 0) ||
      collator.compare(a.name, b.name) ||
      a.memberId - b.memberId,
  );
  let rank = 0;
  return sorted.map(({ finishes, ...e }, i) => {
    if (i === 0 || tied(sorted[i - 1], sorted[i]) !== 0) rank++;
    return { ...e, rank };
  });
}

/**
 * One board after the given events.
 * @param {readonly PointsRow[]} rows
 * @param {readonly number[]} eventIds
 * @param {'class' | 'pax'} board
 * @param {StandingsSeason} season
 */
function boardAfter(rows, eventIds, board, season) {
  const max = board === 'class' ? season.classMaxEvents : season.paxMaxEvents;
  const tieRule = season.standingsTieRule ?? 'rm';
  /** @type {Unranked[]} */
  const entries = tally(rows, eventIds, board).map((t) => {
    const counted = countedEvents(t.attended, max);
    /** @type {Record<number, number>} */
    const perEventE3 = {};
    let totalE3 = 0;
    let totalWithDropsE3 = 0;
    for (const a of t.attended) {
      perEventE3[a.eventId] = a.pointsE3;
      totalE3 += a.pointsE3;
      if (counted.has(a.eventId)) totalWithDropsE3 += a.pointsE3;
    }
    return {
      memberId: t.memberId,
      name: t.name,
      classKey: t.classKey,
      perEventE3,
      droppedEventIds: t.attended.filter((a) => !counted.has(a.eventId)).map((a) => a.eventId),
      totalE3,
      totalWithDropsE3,
      eventCount: t.attended.length,
      qualified: season.eventsToQualify <= 0 || t.attended.length >= season.eventsToQualify,
      finishes: finishCounts(t.attended.filter((a) => counted.has(a.eventId)).map((a) => a.place)),
    };
  });
  /** @type {Map<string, typeof entries>} */
  const groups = new Map();
  for (const e of entries) {
    const g = groups.get(e.classKey);
    if (g) g.push(e);
    else groups.set(e.classKey, [e]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => collator.compare(a, b))
    .flatMap(([, g]) => rankGroup(g, board, tieRule));
}

/**
 * The rows of one sub-board (ladies or rookies), each event re-placed among them on PAX order
 * with points from the PAX table. Entries without a PAX place (no time, FUN) keep 0 points.
 * @param {readonly PointsRow[]} rows
 * @param {'isLadies' | 'isRookie'} flag
 * @param {StandingsSeason} season
 * @returns {PointsRow[]}
 */
export function subBoardRows(rows, flag, season) {
  const picked = rows.filter((r) => r[flag] === true && !r.isFun);
  /** @type {Map<number, number[]>} PAX places of the picked entries, by event. */
  const placesByEvent = new Map();
  for (const r of picked) {
    if (!r.paxPlace || r.paxPlace < 1) continue;
    const list = placesByEvent.get(r.eventId);
    if (list) list.push(r.paxPlace);
    else placesByEvent.set(r.eventId, [r.paxPlace]);
  }
  return picked.map((r) => {
    const own = r.paxPlace ?? 0;
    if (own < 1) return { ...r, paxPlace: 0, paxPointsE3: 0 };
    // Competition places (1, 2, 2, 4), as in the event's PAX results.
    const ahead = (placesByEvent.get(r.eventId) ?? []).filter((p) => p < own).length;
    const place = ahead + 1;
    return {
      ...r,
      paxPlace: place,
      paxPointsE3: tablePointsE3(season.paxPoints ?? [], season.minPaxPoints ?? 0, place),
    };
  });
}

/**
 * Season standings after every counting event, with each entry's rank after the event before.
 * @param {{ events: readonly StandingsEvent[], rows: readonly PointsRow[], season: StandingsSeason }} input
 * @returns {Standings}
 */
export function computeStandings({ events, rows, season }) {
  const eventIds = seasonOrder(events).map((e) => e.id);
  const before = eventIds.slice(0, -1);
  /** @param {'class' | 'pax'} board @param {readonly PointsRow[]} [boardRows] */
  const withPrior = (board, boardRows = rows) => {
    const now = boardAfter(boardRows, eventIds, board, season);
    const prior = new Map(
      boardAfter(boardRows, before, board, season).map((e) => [
        `${e.memberId}\u0000${e.classKey}`,
        e.rank,
      ]),
    );
    return now.map((e) => {
      const priorRank = prior.get(`${e.memberId}\u0000${e.classKey}`) ?? null;
      return { ...e, priorRank, rankChange: priorRank === null ? null : priorRank - e.rank };
    });
  };
  return {
    eventIds,
    class: withPrior('class'),
    pax: withPrior('pax'),
    ladies: withPrior('pax', subBoardRows(rows, 'isLadies', season)),
    rookie: withPrior('pax', subBoardRows(rows, 'isRookie', season)),
  };
}
