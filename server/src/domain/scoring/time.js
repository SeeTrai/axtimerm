// SPDX-License-Identifier: AGPL-3.0-only

// Time arithmetic for one run, and the one place times are turned into text and back
// (conventions §3). rm mixed Math.round and Math.floor on float seconds, and its basic cone path
// had an operator-precedence bug (rm-findings.md §2); here everything is integer milliseconds.

/** @typedef {import('./types.js').Penalty} Penalty */

/**
 * PAX time: total time × index, truncated to the millisecond as rm stored it (rm-findings.md §2).
 * The product of two integers is exact, so the division can't land just under a whole number and
 * truncate wrongly.
 * @param {number} totalMs
 * @param {number} paxIndexE4 0.857 → 8570.
 * @returns {number}
 */
export function paxTime(totalMs, paxIndexE4) {
  if (totalMs <= 0) return 0;
  return Math.floor((totalMs * paxIndexE4) / 10000);
}

/**
 * Total and PAX time of a run. The penalty doesn't change them: whether the run counts is decided
 * by `countedRuns`. A run without a time (raw 0) scores 0, cones or not.
 * @param {{ rawMs: number, cones: number }} run
 * @param {{ conePenaltyMs: number, paxIndexE4: number }} rules
 * @returns {{ totalMs: number, paxMs: number }}
 */
export function scoreRun(run, { conePenaltyMs, paxIndexE4 }) {
  if (run.rawMs <= 0) return { totalMs: 0, paxMs: 0 };
  const totalMs = run.rawMs + run.cones * conePenaltyMs;
  return { totalMs, paxMs: paxTime(totalMs, paxIndexE4) };
}

/** Short labels shown instead of a time, as on rm's screens (rm wrote RERUN; RRN fits a column). */
const PENALTY_LABELS = Object.freeze({ dnf: 'DNF', off: 'OFF', rerun: 'RRN' });

/**
 * A time for display: seconds with three decimals (`45.123`, `75.010`), as autocross results
 * show them, never minutes. With a penalty, its label instead. No time (0 or less) is ''.
 * @param {number} ms
 * @param {Penalty} [penalty]
 * @returns {string}
 */
export function formatTime(ms, penalty = '') {
  if (penalty) return PENALTY_LABELS[penalty];
  if (!(ms > 0)) return '';
  const whole = Math.trunc(ms);
  return `${Math.floor(whole / 1000)}.${String(whole % 1000).padStart(3, '0')}`;
}

/**
 * Reads a time typed by hand: `45.123`, `45.1`, `45`, `1:05.123`. Returns milliseconds, or null
 * when the text isn't a time. More than three decimals is refused rather than rounded, so a typo
 * can't quietly change a result.
 * @param {string} text
 * @returns {number | null}
 */
export function parseTime(text) {
  const value = String(text).trim();
  const minuteForm = /^(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(value);
  const secondForm = /^(\d{1,6})(?:\.(\d{1,3}))?$/.exec(value);
  if (minuteForm) {
    const [, minutes, seconds, fraction = ''] = minuteForm;
    return (Number(minutes) * 60 + Number(seconds)) * 1000 + Number(fraction.padEnd(3, '0'));
  }
  if (secondForm) {
    const [, seconds, fraction = ''] = secondForm;
    return Number(seconds) * 1000 + Number(fraction.padEnd(3, '0'));
  }
  return null;
}
