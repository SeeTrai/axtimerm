// SPDX-License-Identifier: AGPL-3.0-only

// Results of past seasons stay as rm stored them (Chris, 2026-12-11): they were published and
// settled years ago, so RM 3 doesn't score them again. rm's best times, places and points are
// taken as they are; only what hangs on them (gaps, the TTOD block) is worked out from them, since
// rm's own copies of those were floored in float seconds. Pure.

import { classGroupOf } from '../../scoring/rankings.js';
import { eventStats } from '../../scoring/stats.js';
import { toMs } from './map.js';

/** @typedef {import('./read.js').RmStoredResult} RmStoredResult */

/**
 * The results rm stored for an entry, in RM 3's units.
 * @param {RmStoredResult} s
 */
export function storedResult(s) {
  return {
    bestMs: toMs(s.bestTime),
    bestPaxMs: toMs(s.bestPaxTime),
    rankOverall: s.rankOverall,
    rankClass: s.rankClass,
    rankPax: s.rankPax,
    classPointsE3: Math.round(s.classPoints * 1000),
    paxPointsE3: Math.round(s.paxPoints * 1000),
  };
}

/**
 * Gaps to the leader and to the driver ahead, for drivers with a place and a time.
 * @template {{ id: number }} P
 * @param {readonly P[]} drivers
 * @param {(p: P) => number} placeOf
 * @param {(p: P) => number} timeOf
 * @returns {Map<number, { diff: number, prev: number }>}
 */
function gaps(drivers, placeOf, timeOf) {
  const placed = drivers
    .filter((p) => placeOf(p) > 0 && timeOf(p) > 0)
    .sort((a, b) => placeOf(a) - placeOf(b) || timeOf(a) - timeOf(b));
  // rm's places can be older than its times, so a gap could come out below zero.
  const behind = (/** @type {P} */ p, /** @type {P} */ other) =>
    Math.max(0, timeOf(p) - timeOf(other));
  return new Map(
    placed.map((p, i) => [
      p.id,
      { diff: behind(p, placed[0]), prev: i > 0 ? behind(p, placed[i - 1]) : 0 },
    ]),
  );
}

/**
 * An event's entries with rm's stored results in place of RM 3's.
 * @template {import('../../scoring/types.js').ParticipantResults & {
 *   id: number, className: string, paxClass: string, isLadies: boolean, isFun: boolean }} P
 * @param {readonly P[]} scored As RM 3 scores the event: the run, cone and DNF counts are kept.
 * @param {ReadonlyMap<number, RmStoredResult>} stored By RM 3 entry id.
 */
export function settleResults(scored, stored) {
  const withStored = scored.map((p) => {
    const s = stored.get(p.id);
    return s ? { ...p, ...storedResult(s) } : p;
  });
  const overall = gaps(
    withStored,
    (p) => p.rankOverall,
    (p) => p.bestMs,
  );
  const pax = gaps(
    withStored,
    (p) => p.rankPax,
    (p) => p.bestPaxMs,
  );
  /** @type {Map<number, { diff: number, prev: number }>} */
  const inClass = new Map();
  /** @type {Map<string, (typeof withStored)[number][]>} */
  const groups = new Map();
  for (const p of withStored) {
    const key = classGroupOf(p);
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  for (const group of groups.values()) {
    const usePax = group.some((p) => p.paxClass !== '');
    const found = gaps(
      group,
      (p) => p.rankClass,
      (p) => (usePax ? p.bestPaxMs : p.bestMs),
    );
    for (const [id, gap] of found) inClass.set(id, gap);
  }
  const participants = withStored.map((p) => ({
    ...p,
    diffOverallMs: overall.get(p.id)?.diff ?? 0,
    diffPrevOverallMs: overall.get(p.id)?.prev ?? 0,
    diffPaxMs: pax.get(p.id)?.diff ?? 0,
    diffPrevPaxMs: pax.get(p.id)?.prev ?? 0,
    diffClassMs: inClass.get(p.id)?.diff ?? 0,
    diffPrevClassMs: inClass.get(p.id)?.prev ?? 0,
  }));
  return { participants, stats: eventStats(participants) };
}
