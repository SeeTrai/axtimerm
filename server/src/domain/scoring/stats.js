// SPDX-License-Identifier: AGPL-3.0-only

// The event's TTOD block (phase-04a P4A.4): fastest drivers by category and the "fun" counts.
// Each entry names a participant and their time or count; screens look up names and cars.

/**
 * @typedef {{ participantId: number | string | null, ms: number }} TimeStat
 * @typedef {{ participantId: number | string | null, count: number }} CountStat
 * @typedef {{
 *   ttod: TimeStat, pax: TimeStat, mens: TimeStat, womens: TimeStat, fun: TimeStat,
 *   coneKiller: CountStat, mostDnfs: CountStat, mostReruns: CountStat,
 * }} EventStats
 */

/**
 * @typedef {{
 *   id: number | string,
 *   isLadies: boolean,
 *   isFun: boolean,
 *   bestMs: number,
 *   bestPaxMs: number,
 *   rankOverall: number,
 *   rankPax: number,
 *   totalCones: number,
 *   totalDnfs: number,
 *   totalReruns: number,
 * }} StatsInput
 */

/** @type {TimeStat} */
const NO_TIME = Object.freeze({ participantId: null, ms: 0 });
/** @type {CountStat} */
const NO_COUNT = Object.freeze({ participantId: null, count: 0 });

/**
 * Overall order: ranked drivers by place, then drivers without a time, each in the order given.
 * @param {readonly StatsInput[]} participants
 */
const overallOrder = (participants) =>
  participants
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.rankOverall || Infinity) - (b.p.rankOverall || Infinity) || a.i - b.i)
    .map(({ p }) => p);

/**
 * TTOD and fun stats for an event whose participants are already ranked (`rankOverall`,
 * `rankPax`). As in rm: men's is the fastest driver not marked ladies (FUN included), PAX leaves
 * FUN out (it is PAX place 1), and a count goes to the first driver with the highest count in
 * overall order. A category nobody qualifies for has no participant.
 * @param {readonly StatsInput[]} participants
 * @returns {EventStats}
 */
export function eventStats(participants) {
  const ordered = overallOrder(participants);
  const timed = ordered.filter((p) => p.rankOverall > 0);
  /** @param {StatsInput | undefined} p @returns {TimeStat} */
  const time = (p) => (p ? { participantId: p.id, ms: p.bestMs } : NO_TIME);
  /** @param {(p: StatsInput) => number} countOf @returns {CountStat} */
  const most = (countOf) => {
    let best = NO_COUNT;
    for (const p of ordered) {
      if (countOf(p) > best.count) best = { participantId: p.id, count: countOf(p) };
    }
    return best;
  };
  const paxWinner = participants.find((p) => p.rankPax === 1);
  return {
    ttod: time(timed[0]),
    pax: paxWinner ? { participantId: paxWinner.id, ms: paxWinner.bestPaxMs } : NO_TIME,
    mens: time(timed.find((p) => !p.isLadies)),
    womens: time(timed.find((p) => p.isLadies)),
    fun: time(timed.find((p) => p.isFun)),
    coneKiller: most((p) => p.totalCones),
    mostDnfs: most((p) => p.totalDnfs),
    mostReruns: most((p) => p.totalReruns),
  };
}
