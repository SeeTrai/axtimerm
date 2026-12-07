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

export {};
