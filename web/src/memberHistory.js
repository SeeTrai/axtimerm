// SPDX-License-Identifier: AGPL-3.0-only
// The member page's event history (parity CA-12): one row per event the member entered, from
// GET /members/:id/events.

import { pointsText } from './leaderboard.js';
import { formatMs } from './timeKeeper.js';

/** @typedef {import('./api/members.js').MemberEvent} MemberEvent */

/**
 * What one history row shows. Places and times are blank ("—") before the driver has a counted
 * run; FUN entries have no class place or points.
 * @param {MemberEvent} h
 * @returns {{ best: string, classPlace: string, points: string, runs: string }}
 */
export function historyRow(h) {
  const ran = h.rankOverall > 0;
  const competes = ran && !h.isFun;
  return {
    best: ran ? formatMs(h.bestMs) : '—',
    classPlace: competes && h.rankClass > 0 ? `${h.rankClass} of ${h.classSize}` : '—',
    points:
      competes && h.countsForPoints && h.classPointsE3 > 0 ? pointsText(h.classPointsE3) : '—',
    runs:
      h.totalRuns === 0
        ? 'No runs'
        : `${h.totalRuns} ${h.totalRuns === 1 ? 'run' : 'runs'}${h.totalCones > 0 ? `, ${h.totalCones} ${h.totalCones === 1 ? 'cone' : 'cones'}` : ''}`,
  };
}
