// SPDX-License-Identifier: GPL-3.0-only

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
 * }} ParticipantSummary
 */

export {};
