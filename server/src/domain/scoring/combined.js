// SPDX-License-Identifier: AGPL-3.0-only

// Combined results over segments (phase-14 P14.3): each driver's best from every segment added
// up, ranked overall, on PAX and in class. A segment is a day of a multi-day event today; sessions
// of one day (P4A.6) or the two courses of a ProSolo (PS-2) only need a different caller, because
// this file knows nothing about events.
//
// Combined PAX: when a driver's PAX index is the same in every segment, the index is applied once
// to the combined time, as SCCA ProSolo scores index classes. When it differs (a class change),
// each segment's own PAX time is added up, so every day keeps the PAX time that day showed.
//
// Ties: there is no "next run" for a combined time, so tied combined times are broken by the
// better single-segment best, then the next one, and only drivers equal on all of them share a
// place (phase-14 open question 5). That is the rankings' own list-of-times rule.

import { classGroupOf, rankClass, rankOverall, rankPax, tablePointsE3 } from './rankings.js';

/**
 * One segment's result for a driver: the best total and PAX time (0 = no time that segment), the
 * PAX index the PAX time used, and the class group the driver ran in.
 * @typedef {{ bestMs: number, bestPaxMs: number, paxIndexE4: number, classKey: string }} SegmentBest
 */

/**
 * A driver to combine: the latest entry's identity and class, and one result per segment in
 * segment order (`null` when the driver wasn't entered in that segment).
 * @typedef {{
 *   id: number | string,
 *   carNumber: string,
 *   className: string,
 *   paxClass: string,
 *   isFun: boolean,
 *   isLadies: boolean,
 *   segments: readonly (SegmentBest | null)[],
 * }} CombineDriver
 */

/**
 * How drivers missing a segment are placed: `unranked` lists them without a place, `after` places
 * them after every driver with all segments, by the number of segments with a time, then time.
 * @typedef {{ missingSegment: 'unranked' | 'after' }} CombineRules
 */

/**
 * A driver's combined result. Times are the sum over the segments the driver has a time in;
 * `combinedSegments` says how many that is. Places are 0 when the driver has none. Gaps are to
 * P1 and to the car ahead, as on a single day; drivers placed `after` the full field have gaps of
 * 0, since a time over fewer segments can't be compared.
 * @typedef {{
 *   id: number | string,
 *   combinedMs: number,
 *   combinedPaxMs: number,
 *   combinedSegments: number,
 *   rankCombinedOverall: number,
 *   diffCombinedOverallMs: number,
 *   diffPrevCombinedOverallMs: number,
 *   rankCombinedPax: number,
 *   diffCombinedPaxMs: number,
 *   diffPrevCombinedPaxMs: number,
 *   rankCombinedClass: number,
 *   diffCombinedClassMs: number,
 *   diffPrevCombinedClassMs: number,
 *   combinedFlags: number,
 * }} CombinedResult
 */

/** `combinedFlags` bit: the driver's class group differs between segments (no class place). */
export const COMBINED_CHANGED_CLASS = 1;
/** `combinedFlags` bit: the driver has no time in at least one segment. */
export const COMBINED_MISSING = 2;

/** Points aren't worked out here (P14.6 does it from the places), so the tables are empty. */
const NO_POINTS = /** @type {import('./types.js').SeasonRules} */ ({
  classPoints: [],
  paxPoints: [],
  classMethod: 'table',
  minClassPoints: 0,
  minPaxPoints: 0,
});

/**
 * @param {SegmentBest | null} s
 * @returns {s is SegmentBest}
 */
const hasTime = (s) => s !== null && s.bestMs > 0;

/**
 * A driver's sums and tie-break lists, before ranking.
 * @param {CombineDriver} d
 */
function sumUp(d) {
  const timed = d.segments.filter(hasTime);
  const combinedMs = timed.reduce((sum, s) => sum + s.bestMs, 0);
  const indexes = new Set(timed.map((s) => s.paxIndexE4));
  const [onlyIndex] = indexes;
  const combinedPaxMs =
    indexes.size === 1
      ? Math.floor((combinedMs * onlyIndex) / 10000)
      : timed.reduce((sum, s) => sum + s.bestPaxMs, 0);
  const latestKey = classGroupOf(d);
  const changedClass = d.segments.some((s) => s !== null && s.classKey !== latestKey);
  const missing = timed.length < d.segments.length;
  const fastestFirst = (/** @type {number[]} */ xs) => xs.sort((a, b) => a - b);
  return {
    driver: d,
    combinedMs,
    combinedPaxMs,
    combinedSegments: timed.length,
    flags: (changedClass ? COMBINED_CHANGED_CLASS : 0) | (missing ? COMBINED_MISSING : 0),
    timesMs: timed.length > 0 ? [combinedMs, ...fastestFirst(timed.map((s) => s.bestMs))] : [],
    paxTimesMs:
      timed.length > 0 ? [combinedPaxMs, ...fastestFirst(timed.map((s) => s.bestPaxMs))] : [],
  };
}

/** @typedef {ReturnType<typeof sumUp>} Summed */

/**
 * The drivers to place, in tiers ranked one after another: everyone with every segment first,
 * then (rule `after`) those with one segment fewer, and so on. Under `unranked` only the first
 * tier is placed.
 * @param {readonly Summed[]} summed
 * @param {number} segmentCount
 * @param {CombineRules} rules
 */
function tiers(summed, segmentCount, rules) {
  const out = [summed.filter((s) => s.combinedSegments === segmentCount)];
  if (rules.missingSegment === 'after') {
    for (let n = segmentCount - 1; n > 0; n--) {
      out.push(summed.filter((s) => s.combinedSegments === n));
    }
  }
  return out;
}

/**
 * Places one board tier by tier. `rank` ranks a list of drivers and returns, for each, its place
 * and gaps (0 = no place) and a group key (one group for overall and PAX, the class for class).
 * @param {readonly Summed[][]} tierList
 * @param {(tier: readonly Summed[]) => Map<Summed, { group: string, rank: number, diffMs: number, diffPrevMs: number }>} rank
 */
function placeInTiers(tierList, rank) {
  /** @type {Map<Summed, { rank: number, diffMs: number, diffPrevMs: number }>} */
  const placed = new Map();
  /** @type {Map<string, number>} drivers already placed in each group */
  const before = new Map();
  tierList.forEach((tier, i) => {
    const ranked = rank(tier);
    /** @type {Map<string, number>} */
    const placedNow = new Map();
    for (const [s, x] of ranked) {
      if (x.rank === 0) continue;
      const offset = before.get(x.group) ?? 0;
      placed.set(s, {
        rank: x.rank + offset,
        diffMs: i === 0 ? x.diffMs : 0,
        diffPrevMs: i === 0 ? x.diffPrevMs : 0,
      });
      placedNow.set(x.group, (placedNow.get(x.group) ?? 0) + 1);
    }
    for (const [group, n] of placedNow) before.set(group, (before.get(group) ?? 0) + n);
  });
  return placed;
}

/**
 * @param {Summed} s
 * @returns {import('./types.js').RankInput & { summed: Summed }}
 */
const rankInput = (s) => ({
  id: s.driver.id,
  carNumber: s.driver.carNumber,
  className: s.driver.className,
  paxClass: s.driver.paxClass,
  isFun: s.driver.isFun,
  bestMs: s.combinedMs,
  bestPaxMs: s.combinedPaxMs,
  timesMs: s.timesMs,
  paxTimesMs: s.paxTimesMs,
  summed: s,
});

/**
 * Combined results for drivers over a number of segments. Every driver given is ranked together,
 * including those missing a segment (for days: day-1 drivers who didn't come back), so the places
 * are the same whichever of them a caller stores. Returns one result per driver, in the order
 * given; nothing given is changed.
 * @param {{ drivers: readonly CombineDriver[], segmentCount: number, rules: CombineRules }} input
 * @returns {CombinedResult[]}
 */
export function combineSegments({ drivers, segmentCount, rules }) {
  const summed = drivers.map(sumUp);
  const tierList = tiers(summed, segmentCount, rules);

  const overall = placeInTiers(tierList, (tier) => {
    const ranked = rankOverall(tier.map(rankInput));
    return new Map(
      ranked.map((r) => [
        r.summed,
        {
          group: '',
          rank: r.rankOverall,
          diffMs: r.diffOverallMs,
          diffPrevMs: r.diffPrevOverallMs,
        },
      ]),
    );
  });
  const pax = placeInTiers(tierList, (tier) => {
    const ranked = rankPax(tier.map(rankInput), NO_POINTS);
    return new Map(
      ranked.map((r) => [
        r.summed,
        { group: '', rank: r.rankPax, diffMs: r.diffPaxMs, diffPrevMs: r.diffPrevPaxMs },
      ]),
    );
  });
  // A driver who changed class has no class place (phase-14 open question 4).
  const sameClass = tierList.map((tier) => tier.filter((s) => !(s.flags & COMBINED_CHANGED_CLASS)));
  const byClass = placeInTiers(sameClass, (tier) => {
    const ranked = rankClass(tier.map(rankInput), NO_POINTS);
    return new Map(
      ranked.map((r) => [
        r.summed,
        {
          group: classGroupOf(r),
          rank: r.rankClass,
          diffMs: r.diffClassMs,
          diffPrevMs: r.diffPrevClassMs,
        },
      ]),
    );
  });

  return summed.map((s) => {
    const o = overall.get(s);
    const p = pax.get(s);
    const c = byClass.get(s);
    return {
      id: s.driver.id,
      combinedMs: s.combinedMs,
      combinedPaxMs: s.combinedPaxMs,
      combinedSegments: s.combinedSegments,
      rankCombinedOverall: o?.rank ?? 0,
      diffCombinedOverallMs: o?.diffMs ?? 0,
      diffPrevCombinedOverallMs: o?.diffPrevMs ?? 0,
      rankCombinedPax: p?.rank ?? 0,
      diffCombinedPaxMs: p?.diffMs ?? 0,
      diffPrevCombinedPaxMs: p?.diffPrevMs ?? 0,
      rankCombinedClass: c?.rank ?? 0,
      diffCombinedClassMs: c?.diffMs ?? 0,
      diffPrevCombinedClassMs: c?.diffPrevMs ?? 0,
      combinedFlags: s.flags,
    };
  });
}

/**
 * @typedef {{ participantId: number | string | null, ms: number }} CombinedTime
 * @typedef {{ overall: CombinedTime, pax: CombinedTime, mens: CombinedTime, womens: CombinedTime }} CombinedTopTimes
 */

/** @type {CombinedTime} */
const NONE = Object.freeze({ participantId: null, ms: 0 });

/**
 * Fastest combined times: overall, PAX, men's and ladies', from placed combined results. As on a
 * single day, men's is the fastest driver not marked ladies (FUN included). Only placed drivers
 * count, so a driver missing a segment never takes a top time under `unranked`.
 * @param {readonly CombinedResult[]} results
 * @param {readonly { id: number | string, isLadies: boolean }[]} drivers The same drivers, for who is ladies.
 * @returns {CombinedTopTimes}
 */
export function combinedTopTimes(results, drivers) {
  const ladies = new Set(drivers.filter((d) => d.isLadies).map((d) => d.id));
  const byPlace = (/** @type {(r: CombinedResult) => number} */ rankOf) =>
    results
      .filter((r) => rankOf(r) > 0)
      .map((r, i) => ({ r, i }))
      .sort((a, b) => rankOf(a.r) - rankOf(b.r) || a.i - b.i)
      .map(({ r }) => r);
  const overall = byPlace((r) => r.rankCombinedOverall);
  const pax = byPlace((r) => r.rankCombinedPax);
  /** @param {CombinedResult | undefined} r @param {number} [ms] */
  const time = (r, ms) => (r ? { participantId: r.id, ms: ms ?? r.combinedMs } : NONE);
  return {
    overall: time(overall[0]),
    pax: time(pax[0], pax[0]?.combinedPaxMs),
    mens: time(overall.find((r) => !ladies.has(r.id))),
    womens: time(overall.find((r) => ladies.has(r.id))),
  };
}

/**
 * @typedef {{
 *   id: number | string, className: string, paxClass: string, combinedMs: number,
 *   combinedPaxMs: number, rankCombinedClass: number, rankCombinedPax: number,
 * }} CombinedPlaced
 */

/**
 * Season points from combined places (phase-14 P14.6, `points_from = 'combined'`): the same rules
 * as a single day's `rankPax` and `rankClass`, applied to the combined boards. A driver without a
 * place scores 0.
 * @param {readonly CombinedPlaced[]} lines
 * @param {import('./types.js').SeasonRules} season
 * @returns {Map<number | string, { classPointsE3: number, paxPointsE3: number }>}
 */
export function combinedPointsE3(lines, season) {
  /** @type {Map<string, CombinedPlaced[]>} */
  const groups = new Map();
  for (const l of lines) {
    const key = classGroupOf(l);
    const list = groups.get(key);
    if (list) list.push(l);
    else groups.set(key, [l]);
  }
  /** @type {Map<number | string, { classPointsE3: number, paxPointsE3: number }>} */
  const out = new Map();
  for (const list of groups.values()) {
    const usePax = list.some((l) => l.paxClass !== '');
    /** @param {CombinedPlaced} l */
    const timeOf = (l) => (usePax ? l.combinedPaxMs : l.combinedMs);
    const winner = list.find((l) => l.rankCombinedClass === 1);
    for (const l of list) {
      let classPointsE3 = 0;
      if (l.rankCombinedClass > 0) {
        if (season.classMethod === 'besttimediffpct') {
          const time = timeOf(l);
          const best = winner ? timeOf(winner) : time;
          classPointsE3 = time === 0 ? 1_000_000 : Math.floor((best * 1_000_000) / time);
        } else {
          classPointsE3 = tablePointsE3(
            season.classPoints,
            season.minClassPoints,
            l.rankCombinedClass,
          );
        }
      }
      const paxPointsE3 =
        l.rankCombinedPax > 0
          ? tablePointsE3(season.paxPoints, season.minPaxPoints, l.rankCombinedPax)
          : 0;
      out.set(l.id, { classPointsE3, paxPointsE3 });
    }
  }
  return out;
}
