// SPDX-License-Identifier: AGPL-3.0-only

// The announcer's feed (phase 6, P6.3; replaces rm's announcer page): each finish with what it
// did for the driver, taken from the snapshot the timing service keeps on the run (P4A.4), and
// who is on course and up next. Pure functions; the view keeps the streams.

import { classGroupOf } from '../../server/src/domain/scoring/rankings.js';
import { formatMs } from './timeKeeper.js';

/** @typedef {import('./results.js').ResultItem} ResultItem */

/**
 * A finished run as the public runs stream sends it, with the announcer snapshot.
 * @typedef {import('./results.js').ResultRun & {
 *   finishedAt: number | null,
 *   rankOverall: number, rankClass: number, rankPax: number,
 *   rankOverallChange: number, rankClassChange: number, rankPaxChange: number,
 *   timeOffBestMs: number, timeOffPaxMs: number,
 * }} AnnouncedRun
 */

/**
 * @typedef {object} FeedItem
 * @property {AnnouncedRun} run
 * @property {ResultItem | null} driver
 * @property {ResultItem | null} leader The driver's class leader now (null when it is them,
 *   nobody has a time, or the run left the driver leading the class: "Leads SS" next to a gap
 *   to someone who took the lead later would read wrong).
 * @property {number} gapMs The run's gap to that leader's best, on the time the class ranks on
 *   (0 when there is no leader or the run had no time).
 * @property {boolean} usesPax Whether the class group ranks on PAX time.
 * @property {string | null} group The class group the driver's class place is in: the PAX class
 *   when their class has one (an SS driver in PRO is ranked within PRO), else the class.
 */

/**
 * The newest finishes first, each with its driver and their class leader as results stand now.
 * @param {readonly AnnouncedRun[]} runs Finished runs, newest first (as `useAllRuns` keeps them).
 * @param {readonly ResultItem[]} results
 * @param {number} [limit]
 * @returns {FeedItem[]}
 */
export function feedItems(runs, results, limit = 30) {
  const byId = new Map(results.map((p) => [p.id, p]));
  /** @type {Map<string, ResultItem>} */
  const leaders = new Map();
  for (const p of results) if (p.rankClass === 1) leaders.set(classGroupOf(p), p);
  /** @type {FeedItem[]} */
  const items = [];
  for (const run of runs) {
    if (run.status !== 'F') continue;
    const driver = byId.get(run.participantId) ?? null;
    const group = driver ? classGroupOf(driver) : null;
    const usesPax = driver
      ? results.some((p) => classGroupOf(p) === group && p.paxClass !== '')
      : false;
    const top = group === null ? null : (leaders.get(group) ?? null);
    const leader = top && top.id !== run.participantId && run.rankClass !== 1 ? top : null;
    const runTime = usesPax ? run.paxMs : run.totalMs;
    const leaderTime = leader ? (usesPax ? leader.bestPaxMs : leader.bestMs) : 0;
    const gapMs =
      leader && !run.penalty && runTime > 0 && leaderTime > 0 ? runTime - leaderTime : 0;
    items.push({ run, driver, leader, gapMs, usesPax, group });
    if (items.length >= limit) break;
  }
  return items;
}

/**
 * How a place moved, as an arrow: "▲3" up three places, "▼1" down one, empty for no move. The
 * snapshot stores new − old, so a negative change is a move up.
 * @param {number} change
 */
export function moveText(change) {
  if (change < 0) return `▲${-change}`;
  if (change > 0) return `▼${change}`;
  return '';
}

/**
 * Words for the same move, for screen readers.
 * @param {number} change
 */
export function moveLabel(change) {
  if (change < 0) return `up ${-change}`;
  if (change > 0) return `down ${change}`;
  return '';
}

/**
 * "−0.512 off their best" when the run was a new best that cut time, else empty.
 * @param {number} ms
 */
export const timeOffText = (ms) => (ms > 0 ? `−${formatMs(ms)} off their best` : '');

/**
 * Gap to the class leader: "+0.512 back of #11", or empty.
 * @param {FeedItem} item
 */
export const leaderGapText = (item) =>
  item.leader && item.gapMs > 0 ? `+${formatMs(item.gapMs)} back of #${item.leader.carNumber}` : '';

/**
 * Who is on course and who is up next. The first queued cars are the ones on course, one per
 * start, as the Time Keeper shows them.
 * @template T
 * @param {readonly T[]} queue Queued runs in order.
 * @param {number} onCourse How many cars are on course.
 * @param {number} [nextCount]
 * @returns {{ onCourse: T[], upNext: T[] }}
 */
export function courseView(queue, onCourse, nextCount = 5) {
  const n = Math.min(onCourse, queue.length);
  return { onCourse: queue.slice(0, n), upNext: queue.slice(n, n + nextCount) };
}
