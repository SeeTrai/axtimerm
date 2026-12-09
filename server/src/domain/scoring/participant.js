// SPDX-License-Identifier: AGPL-3.0-only

// A driver's totals and best times from their runs (phase-04a P4A.2). Always recomputed from all
// of the driver's runs: rm's incremental update and its full recalculation disagreed
// (rm-findings.md §2).

import { countedRuns } from './runs.js';
import { scoreRun } from './time.js';

/** @typedef {import('./types.js').RunInput} RunInput */
/** @typedef {import('./types.js').EventRules} EventRules */
/** @typedef {import('./types.js').ParticipantSummary} ParticipantSummary */

/**
 * Totals for one driver, from their runs (queued runs are ignored), as rm's
 * `recalcParticipantRecord` kept them:
 * - `totalRuns`: finished runs, reruns included.
 * - `countedRuns`: finished runs that used up one of the driver's runs (all but reruns), DNF and
 *   off course included. This is the run count rm showed next to each driver
 *   (`totalCountedRuns`), not the number of runs eligible for best time.
 * - `totalCones`: cones over every finished run, penalties and reruns included.
 * - `totalDnfs`, `totalReruns`: finished runs with that penalty (off course has no total).
 * - `bestMs`, `bestPaxMs`: the lowest total and PAX time of the runs that count toward best time
 *   (`countedRuns()` in runs.js); 0 when none does.
 * - `timesMs`, `paxTimesMs`: those runs' total and PAX times, fastest first, for tie-breaks.
 * @param {{ paxIndexE4: number }} participant
 * @param {readonly RunInput[]} runsOfOneDriver
 * @param {EventRules} rules
 * @returns {ParticipantSummary}
 */
export function summarizeParticipant(participant, runsOfOneDriver, rules) {
  const finished = runsOfOneDriver.filter((run) => run.status === 'F');
  const scoring = { conePenaltyMs: rules.conePenaltyMs, paxIndexE4: participant.paxIndexE4 };
  const scored = countedRuns(finished, { maxRuns: rules.maxRuns }).map((run) =>
    scoreRun(run, scoring),
  );
  const timesMs = scored.map((t) => t.totalMs).sort((a, b) => a - b);
  const paxTimesMs = scored.map((t) => t.paxMs).sort((a, b) => a - b);
  const withPenalty = (/** @type {string} */ penalty) =>
    finished.filter((run) => run.penalty === penalty).length;
  return {
    totalRuns: finished.length,
    countedRuns: finished.length - withPenalty('rerun'),
    totalCones: finished.reduce((sum, run) => sum + run.cones, 0),
    totalDnfs: withPenalty('dnf'),
    totalReruns: withPenalty('rerun'),
    bestMs: timesMs[0] ?? 0,
    bestPaxMs: paxTimesMs[0] ?? 0,
    timesMs,
    paxTimesMs,
  };
}
