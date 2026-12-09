// SPDX-License-Identifier: AGPL-3.0-only

// The event leaderboard (phase 6, P6.5; the event half of rm's event_leaderboard): class and
// PAX points this event earned, as the scoring computed them (`classPointsE3`, `paxPointsE3`).
// Season totals with drops and previous ranks come with Phase 7. Pure functions.

import { classGroups, paxOrder } from './results.js';
import { formatMs } from './timeKeeper.js';

/** @typedef {import('./results.js').ResultItem} ResultItem */

/**
 * @typedef {{ driver: ResultItem, place: number, timeMs: number, pointsE3: number }} BoardRow
 * @typedef {{ key: string, label: string, usesPax: boolean, rows: BoardRow[] }} ClassBoard
 */

export const BOARDS = Object.freeze(
  /** @type {const} */ ([
    { key: 'class', label: 'Class points' },
    { key: 'pax', label: 'PAX points' },
  ]),
);

/**
 * The board named in the address, or the class board.
 * @param {unknown} value
 * @returns {'class' | 'pax'}
 */
export const boardOf = (value) => (value === 'pax' ? 'pax' : 'class');

/**
 * Points as people read them: points are stored × 1000 because class "best time %" points have
 * three decimals; whole points show without them ("100", "97.5", "987.654").
 * @param {number} e3
 */
export function pointsText(e3) {
  const whole = Math.trunc(e3 / 1000);
  const frac = Math.abs(e3 % 1000);
  if (frac === 0) return String(whole);
  return `${e3 < 0 && whole === 0 ? '-' : ''}${whole}.${String(frac).padStart(3, '0').replace(/0+$/, '')}`;
}

/**
 * Class boards: one per class group, as on the results page, each by class place; drivers with no
 * place yet come last with no points.
 * @param {readonly ResultItem[]} list
 * @returns {ClassBoard[]}
 */
export const classBoards = (list) =>
  classGroups(list).map((g) => ({
    key: g.key,
    label: g.label,
    usesPax: g.usesPax,
    rows: g.drivers.map((driver) => ({
      driver,
      place: driver.rankClass,
      timeMs: g.usesPax ? driver.bestPaxMs : driver.bestMs,
      pointsE3: driver.rankClass > 0 ? (driver.classPointsE3 ?? 0) : 0,
    })),
  }));

/**
 * The PAX board: drivers with a PAX place, by place. FUN drivers and drivers with no time have no
 * PAX place, so they aren't on it.
 * @param {readonly ResultItem[]} list
 * @returns {BoardRow[]}
 */
export const paxBoard = (list) =>
  paxOrder(list)
    .filter((driver) => driver.rankPax > 0)
    .map((driver) => ({
      driver,
      place: driver.rankPax,
      timeMs: driver.bestPaxMs,
      pointsE3: driver.paxPointsE3 ?? 0,
    }));

/**
 * A board time: the best (PAX) time, or a dash for a driver with no clean run.
 * @param {number} ms
 */
export const boardTimeText = (ms) => (ms > 0 ? formatMs(ms) : '—');

/**
 * Whether anyone placed got points: false when drivers are placed but all got zero (most often
 * because the season's points tables are empty, though a table of zeros does the same). The
 * page only reports what it sees, not why.
 * @param {readonly ResultItem[]} list
 */
export function pointsAreSet(list) {
  const placed = list.filter((p) => p.rankClass > 0 || p.rankPax > 0);
  return (
    placed.length === 0 ||
    placed.some((p) => (p.classPointsE3 ?? 0) > 0 || (p.paxPointsE3 ?? 0) > 0)
  );
}
