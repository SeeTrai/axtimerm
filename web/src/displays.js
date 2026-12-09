// SPDX-License-Identifier: AGPL-3.0-only

// The on course, chrono and timer display screens (phase 6, P6.4; replace rm's event_oncourse,
// event_chrono and event_timerdisplay). Pure functions; the views keep the streams and the
// ticking clock.

import { classGroupOf } from '../../server/src/domain/scoring/rankings.js';

/**
 * A start on the on-course list, as the `chrono` stream sends it. `at` is the server's clock.
 * @typedef {{ id?: number | null, at: number, stamp: string | null }} CourseStart
 */

/**
 * A queued run as the `queue` stream sends it.
 * @typedef {{
 *   id: number, participantId: number, driverRunNumber: number, cones: number,
 *   penalty: import('./timeKeeper.js').Penalty,
 *   driver: { carNumber: string, firstName: string, lastName: string, className: string,
 *     runGroupId: number | null },
 * }} QueueItem
 */

/**
 * @typedef {{ item: QueueItem | null, start: CourseStart }} CourseCar
 */

/**
 * The cars on course: each start with the queued run it belongs to. The first queued runs are
 * the ones on course, oldest start first, as the Time Keeper shows them; a start with no queued
 * run left (a car nobody queued) has no driver.
 * @param {readonly QueueItem[]} queue
 * @param {readonly CourseStart[]} starts
 * @returns {CourseCar[]}
 */
export const courseCars = (queue, starts) =>
  starts.map((start, i) => ({ item: queue[i] ?? null, start }));

/**
 * The queued runs that haven't started: the cars at the start line.
 * @param {readonly QueueItem[]} queue
 * @param {number} onCourse
 * @param {number} [count]
 */
export const atStartLine = (queue, onCourse, count = 5) => queue.slice(onCourse, onCourse + count);

/**
 * How long a car has been on course, on the server's clock: device time + offset − start. Never
 * negative (a start just in from a server slightly ahead).
 * @param {CourseStart} start
 * @param {number} now This device's clock.
 * @param {number} offset The server's clock minus this device's.
 */
export const runningMs = (start, now, offset) => Math.max(0, now + offset - start.at);

/**
 * A running clock: tenths only, so it doesn't flicker on a TV ("45.1", "1:02.3").
 * @param {number} ms
 */
export function clockText(ms) {
  const tenths = Math.floor(ms / 100);
  const seconds = Math.floor(tenths / 10);
  const t = tenths % 10;
  if (seconds < 60) return `${seconds}.${t}`;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}.${t}`;
}

/**
 * The newest finished runs, newest first.
 * @template {{ status: string }} R
 * @param {readonly R[]} runs Runs newest first (as `useAllRuns` keeps them).
 * @param {number} count
 * @returns {R[]}
 */
export const recentFinishes = (runs, count) => runs.filter((r) => r.status === 'F').slice(0, count);

/**
 * Split times as text: "21.000 · 33.512", or empty.
 * @param {readonly number[] | null | undefined} splits
 * @param {(ms: number) => string} format
 */
export const splitsText = (splits, format) => (splits ?? []).map(format).join(' · ');

/**
 * A finished run with its driver, for the big screens.
 * @template {{ participantId: number }} R
 * @template {{ id: number }} D
 * @param {readonly R[]} runs
 * @param {ReadonlyMap<number, D>} drivers By participant id.
 * @returns {{ run: R, driver: D | null }[]}
 */
export const withDrivers = (runs, drivers) =>
  runs.map((run) => ({ run, driver: drivers.get(run.participantId) ?? null }));

/**
 * Where a run left its driver in class, for the timer display: "P2 in SS", or empty for a run
 * that doesn't count (a penalty, or no class place yet).
 * @param {{ penalty: string, rankClass?: number }} run
 * @param {{ className: string, paxClass: string } | null | undefined} driver
 */
export function placeText(run, driver) {
  if (run.penalty || !run.rankClass) return '';
  // rankClass is the place within the class group: the PAX class when the class has one.
  return `P${run.rankClass} in ${driver ? classGroupOf(driver) : 'class'}`;
}

/**
 * The total time with cones counted in ("47.123"), for a run with cones; empty otherwise (or for
 * a penalty run, which has no total). Uses the run's own `totalMs` from the server, which knows
 * the event's cone penalty even if it changed while the screen was open.
 * @param {{ totalMs: number, cones: number, penalty: string }} run
 * @param {(ms: number) => string} format
 */
export function totalText(run, format) {
  if (run.penalty || run.cones === 0 || run.totalMs <= 0) return '';
  return format(run.totalMs);
}
