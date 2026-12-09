// SPDX-License-Identifier: AGPL-3.0-only

// The manual timer (phase-04b P4B.7; replaces rm's manualtimer): pure helpers for the page.
// The server's chrono stream is the one list of cars on course, whoever started them. A start
// pressed on this device carries this device's clock reading as its stamp, so when that car
// finishes here the time is measured on this device's clock alone: no Wi-Fi delay in it. A car
// started elsewhere (another phone, the timer) is timed by the server, from its start.

import { MAX_MS } from './timeKeeper.js';

/** @typedef {{ at: number, stamp: string | null }} Start */
/** @typedef {{ rawMs?: number, splits?: number[], stamp: string }} FinishBody */

/** How many lines the on-screen log keeps. */
export const LOG_SIZE = 50;

/**
 * The key a start is known by here: the server's time for it, which a reset finish brings back.
 * @param {Start} start
 */
export const startKey = (start) => String(start.at);

/**
 * How long a car has been on course, in whole ms.
 * @param {Start} start
 * @param {{ now: number, offset: number, mine: ReadonlySet<string> }} clock `now` is this device's
 *   clock, `offset` the server's clock minus it, `mine` the stamps of starts pressed here.
 */
export function elapsedMs(start, { now, offset, mine }) {
  const elapsed =
    start.stamp !== null && mine.has(start.stamp)
      ? now - Number(start.stamp)
      : now + offset - start.at;
  return Math.max(0, Math.floor(elapsed));
}

/**
 * The car a split goes to: the oldest car on course that still has a split to take.
 * @param {readonly Start[]} onCourse
 * @param {ReadonlyMap<string, readonly number[]>} splits
 * @param {number} maxSplits
 * @returns {Start | null}
 */
export function nextToSplit(onCourse, splits, maxSplits) {
  return onCourse.find((s) => (splits.get(startKey(s))?.length ?? 0) < maxSplits) ?? null;
}

/**
 * What to send for Finish: the oldest car on course finishes. Null when no car is on course.
 * The time is left out (the server measures it) unless the car was started on this device.
 * @param {readonly Start[]} onCourse
 * @param {ReadonlyMap<string, readonly number[]>} splits
 * @param {{ now: number, offset: number, mine: ReadonlySet<string> }} clock
 * @returns {{ body: FinishBody, key: string, localMs: number } | null}
 */
export function finishBody(onCourse, splits, clock) {
  const first = onCourse[0];
  if (!first) return null;
  const key = startKey(first);
  const localMs = elapsedMs(first, clock);
  const own = first.stamp !== null && clock.mine.has(first.stamp);
  // Same guard for splits: one past it would get the whole finish refused.
  const carSplits = (splits.get(key) ?? []).filter((ms) => ms <= MAX_MS);
  /** @type {FinishBody} */
  const body = { stamp: String(clock.now) };
  // Past the API's typo guard the server would refuse it; let it time the car instead.
  if (own && localMs <= MAX_MS) body.rawMs = localMs;
  if (carSplits.length > 0) body.splits = [...carSplits];
  return { body, key, localMs };
}

/**
 * The splits worth keeping: those of cars on course, and of the last few finished cars (which a
 * reset finish can bring back).
 * @param {ReadonlyMap<string, readonly number[]>} splits
 * @param {readonly Start[]} onCourse
 * @param {readonly string[]} recentlyFinished Keys, newest last.
 * @returns {Map<string, readonly number[]>}
 */
export function keepSplits(splits, onCourse, recentlyFinished) {
  const keep = new Set([...onCourse.map(startKey), ...recentlyFinished.slice(-10)]);
  return new Map([...splits].filter(([key]) => keep.has(key)));
}

/**
 * @typedef {{ id: number, action: string, state: 'sending' | 'ok' | 'warn' | 'failed', text: string }} LogLine
 */

/**
 * Adds or updates a line of the log, newest first.
 * @param {readonly LogLine[]} log
 * @param {LogLine} line
 * @returns {LogLine[]}
 */
export function logLine(log, line) {
  const at = log.findIndex((l) => l.id === line.id);
  if (at === -1) return [line, ...log].slice(0, LOG_SIZE);
  return log.map((l, i) => (i === at ? line : l));
}
