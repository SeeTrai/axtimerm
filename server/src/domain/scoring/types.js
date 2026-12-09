// SPDX-License-Identifier: AGPL-3.0-only

// Shared shapes for the scoring engine (phase-04a). Field names follow data-model.md, camelCased.
// Times are integer milliseconds; a PAX index is an integer in ten-thousandths (0.857 → 8570).

/** @typedef {'' | 'dnf' | 'off' | 'rerun'} Penalty */

/**
 * A run as the engine sees it. `status` is 'Q' while the car is queued or on course and 'F' once
 * it has finished.
 * @typedef {{
 *   id: number,
 *   participantId: number,
 *   runNumber: number,
 *   session: number,
 *   status: 'Q' | 'F',
 *   rawMs: number,
 *   cones: number,
 *   penalty: Penalty,
 * }} RunInput
 */

/**
 * Event settings the engine needs. `maxRuns` 0 means no limit. Only `timeCalc: 'best'` exists so
 * far; the multi-heat methods are P4A.6, only if wanted.
 * @typedef {{ conePenaltyMs: number, maxRuns: number, timeCalc?: 'best' }} EventRules
 */

/**
 * A driver's totals from their runs (participants' cached columns in data-model.md).
 * @typedef {{
 *   totalRuns: number,
 *   countedRuns: number,
 *   totalCones: number,
 *   totalDnfs: number,
 *   totalReruns: number,
 *   bestMs: number,
 *   bestPaxMs: number,
 *   timesMs: number[],
 *   paxTimesMs: number[],
 * }} ParticipantSummary
 * `timesMs` and `paxTimesMs` are the total and PAX times of the runs that count, fastest first:
 * the first is the best time, and the rest break ties in the rankings.
 */

/**
 * What the rankings need of a driver: identity, class and the summary times.
 * @typedef {{
 *   id: number | string,
 *   carNumber: string,
 *   className: string,
 *   paxClass: string,
 *   isFun: boolean,
 *   bestMs: number,
 *   bestPaxMs: number,
 *   timesMs: readonly number[],
 *   paxTimesMs: readonly number[],
 * }} RankInput
 */

/**
 * Season settings for points. A points table lists points by place (1st first); places past its
 * end get the minimum. `besttimediffpct` gives class points as class best ÷ driver's time × 1000.
 * @typedef {{
 *   classPoints: readonly number[],
 *   paxPoints: readonly number[],
 *   classMethod: 'table' | 'besttimediffpct',
 *   minClassPoints: number,
 *   minPaxPoints: number,
 * }} SeasonRules
 */

/**
 * A driver's results as `scoreEvent` writes them (the participants' cached columns). Points are
 * × 1000.
 * @typedef {{
 *   bestMs: number, bestPaxMs: number, totalRuns: number, countedRuns: number,
 *   totalCones: number, totalDnfs: number, totalReruns: number,
 *   rankOverall: number, diffOverallMs: number, diffPrevOverallMs: number,
 *   rankPax: number, diffPaxMs: number, diffPrevPaxMs: number, paxPointsE3: number,
 *   rankClass: number, diffClassMs: number, diffPrevClassMs: number, classPointsE3: number,
 * }} ParticipantResults
 */

export {};
