// SPDX-License-Identifier: AGPL-3.0-only

// The whole scoring pipeline for an event (phase-04a P4A.4). Every change to an event's runs
// rescores the event: rm's incremental updates and its full recalculation disagreed
// (rm-findings.md §2). `rescoreDrivers` only reworks the drivers whose runs changed (their totals
// are rebuilt from all their runs, as in a full rescore) and then places everyone again; a test
// checks it always equals `scoreEvent`.

import { summarizeParticipant } from './participant.js';
import { rankClass, rankOverall, rankPax } from './rankings.js';
import { driverRunNumbers } from './runs.js';
import { eventStats } from './stats.js';
import { scoreRun } from './time.js';

/** @typedef {import('./types.js').RunInput} RunInput */
/** @typedef {import('./types.js').EventRules} EventRules */
/** @typedef {import('./types.js').SeasonRules} SeasonRules */
/** @typedef {import('./stats.js').EventStats} EventStats */
/** @typedef {import('./types.js').ParticipantSummary} ParticipantSummary */

/**
 * A participant as the pipeline takes it.
 * @typedef {{
 *   id: number | string,
 *   carNumber: string,
 *   className: string,
 *   paxClass: string,
 *   paxIndexE4: number,
 *   isLadies: boolean,
 *   isFun: boolean,
 * }} ParticipantInput
 */

/** The participant fields the pipeline writes; `diffResults` compares only these. */
export const PARTICIPANT_RESULT_FIELDS = Object.freeze([
  'bestMs',
  'bestPaxMs',
  'totalRuns',
  'countedRuns',
  'totalCones',
  'totalDnfs',
  'totalReruns',
  'rankOverall',
  'diffOverallMs',
  'diffPrevOverallMs',
  'rankPax',
  'diffPaxMs',
  'diffPrevPaxMs',
  'paxPointsE3',
  'rankClass',
  'diffClassMs',
  'diffPrevClassMs',
  'classPointsE3',
]);

/** The run fields the pipeline writes. */
export const RUN_RESULT_FIELDS = Object.freeze(['driverRunNumber', 'totalMs', 'paxMs']);

/**
 * Scores a whole event: every run's times and driver run number, every driver's totals, places,
 * gaps and points, and the TTOD block. Returns new objects in the order given; the same input
 * always gives the same output. `summaries` (each driver's totals and sorted times) can be handed
 * to `rescoreDrivers` for the next change.
 * @template {ParticipantInput} P
 * @template {RunInput} R
 * @param {{ participants: readonly P[], runs: readonly R[], eventRules: EventRules, seasonRules: SeasonRules }} input
 */
export function scoreEvent({ participants, runs, eventRules, seasonRules }) {
  return rescoreDrivers({ participants, runs, eventRules, seasonRules, previous: null });
}

/**
 * Scores an event again after some drivers' runs changed: only those drivers' runs and totals
 * are worked out again, everyone else's totals come from `previous`. Places, gaps, points and the
 * TTOD block always come from all drivers, since one new time can move anyone. A driver's totals
 * are still always built from all of that driver's runs, never patched (rm-findings.md §2).
 *
 * Gives exactly what `scoreEvent` gives, as long as `previous` came from scoring the same drivers
 * with the same event rules, and every driver whose runs or entry changed since is in `touched`.
 * `runs` in the result holds only the touched drivers' runs (and runs without a driver), in the
 * order given; with `previous: null` every driver counts as touched.
 * @template {ParticipantInput} P
 * @template {RunInput} R
 * @param {{
 *   participants: readonly P[],
 *   runs: readonly R[],
 *   eventRules: EventRules,
 *   seasonRules: SeasonRules,
 *   previous: { summaries: ReadonlyMap<P['id'], ParticipantSummary> } | null,
 *   touched?: ReadonlySet<P['id']>,
 * }} input
 */
export function rescoreDrivers({ participants, runs, eventRules, seasonRules, previous, touched }) {
  const known = previous?.summaries;
  const indexOf = new Map(participants.map((p) => [p.id, p.paxIndexE4]));
  /** A driver to work out again: everyone without a previous total, or one that changed. */
  const redo = (/** @type {P['id']} */ id) => !known?.has(id) || (touched?.has(id) ?? true);

  /** @type {Map<P['id'], R[]>} */
  const runsOf = new Map();
  for (const p of participants) if (redo(p.id)) runsOf.set(p.id, []);
  for (const run of runs) runsOf.get(run.participantId)?.push(run);

  /** @type {Map<number, number>} */
  const numbers = new Map();
  for (const list of runsOf.values()) {
    for (const [id, n] of driverRunNumbers(list)) numbers.set(id, n);
  }
  const scoredRuns = runs
    .filter((run) => runsOf.has(run.participantId) || !indexOf.has(run.participantId))
    .map((run) => ({
      ...run,
      // A run whose driver is missing is kept but scores 0 (the caller shouldn't send one).
      ...(indexOf.has(run.participantId)
        ? scoreRun(run, {
            conePenaltyMs: eventRules.conePenaltyMs,
            paxIndexE4: indexOf.get(run.participantId) ?? 0,
          })
        : { totalMs: 0, paxMs: 0 }),
      driverRunNumber: numbers.get(run.id) ?? 0,
    }));

  /** @type {Map<P['id'], ParticipantSummary>} */
  const summaries = new Map();
  for (const p of participants) {
    const list = runsOf.get(p.id);
    summaries.set(
      p.id,
      list
        ? summarizeParticipant(p, list, eventRules)
        : /** @type {ParticipantSummary} */ (known?.get(p.id)),
    );
  }
  const summarized = participants.map((p) => ({
    ...p,
    .../** @type {ParticipantSummary} */ (summaries.get(p.id)),
  }));
  const ranked = rankClass(rankPax(rankOverall(summarized), seasonRules), seasonRules);
  return { participants: ranked, runs: scoredRuns, stats: eventStats(ranked), summaries };
}

/**
 * Which participants and runs changed results between two scorings, matched by id. Anything new
 * in `after` counts as changed. Used to save and broadcast only what moved.
 * @template {{ id: number | string }} P
 * @template {{ id: number | string }} R
 * @param {{ participants: readonly P[], runs: readonly R[] }} before
 * @param {{ participants: readonly P[], runs: readonly R[] }} after
 * @returns {{ changedParticipants: P[], changedRuns: R[] }}
 */
export function diffResults(before, after) {
  /**
   * @template {{ id: number | string }} T
   * @param {readonly T[]} old
   * @param {readonly T[]} next
   * @param {readonly string[]} fields
   */
  const changed = (old, next, fields) => {
    const byId = new Map(old.map((x) => [x.id, /** @type {Record<string, unknown>} */ (x)]));
    return next.filter((x) => {
      const prev = byId.get(x.id);
      const cur = /** @type {Record<string, unknown>} */ (x);
      return !prev || fields.some((f) => prev[f] !== cur[f]);
    });
  };
  return {
    changedParticipants: changed(
      before.participants,
      after.participants,
      PARTICIPANT_RESULT_FIELDS,
    ),
    changedRuns: changed(before.runs, after.runs, RUN_RESULT_FIELDS),
  };
}
