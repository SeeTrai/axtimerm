// SPDX-License-Identifier: AGPL-3.0-only

// Which of a driver's runs count, and the driver's own run numbers (phase-04a P4A.1).

/** @typedef {import('./types.js').RunInput} RunInput */

/**
 * @param {readonly RunInput[]} runs
 * @returns {RunInput[]} A copy in event run order.
 */
const inRunOrder = (runs) => [...runs].sort((a, b) => a.runNumber - b.runNumber);

/**
 * The driver's own run numbers: 1, 2, 3… in event run order, queued runs included. A rerun doesn't
 * move the counter, so it shares its number with the run that replaces it (rm
 * `renumberParticipantRuns`).
 * @param {readonly RunInput[]} runsOfOneDriver
 * @returns {Map<number, number>} Run id → driver run number.
 */
export function driverRunNumbers(runsOfOneDriver) {
  /** @type {Map<number, number>} */
  const numbers = new Map();
  let next = 1;
  for (const run of inRunOrder(runsOfOneDriver)) {
    numbers.set(run.id, next);
    if (run.penalty !== 'rerun') next += 1;
  }
  return numbers;
}

/**
 * The finished runs that may count toward a driver's best time, in run order. Every finished run
 * except a rerun uses up one of the driver's runs, DNF and off course included (as rm
 * `recalcParticipantRecord`). A run counts when it is clean, has a time, and is within the
 * driver's first `maxRuns` used runs (0 = no limit).
 * @param {readonly RunInput[]} runsOfOneDriver
 * @param {{ maxRuns: number }} rules
 * @returns {RunInput[]}
 */
export function countedRuns(runsOfOneDriver, { maxRuns }) {
  /** @type {RunInput[]} */
  const counted = [];
  let used = 0;
  for (const run of inRunOrder(runsOfOneDriver)) {
    if (run.status !== 'F' || run.penalty === 'rerun') continue;
    used += 1;
    if (maxRuns > 0 && used > maxRuns) break;
    if (run.penalty === '' && run.rawMs > 0) counted.push(run);
  }
  return counted;
}
