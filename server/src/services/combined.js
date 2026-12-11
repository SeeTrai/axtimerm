// SPDX-License-Identifier: AGPL-3.0-only

// Combined results of a multi-day event (phase-14 P14.4): follows each entry's links back to the
// earlier days, combines with the pure `combineSegments`, and stores the results on the entries of
// day 2 and later. Callers run it inside their own transaction (node:sqlite is synchronous) and
// broadcast what it returns after the commit.

import { eventsRepo } from '../db/repos/events.js';
import { multiDayRepo } from '../db/repos/multiDay.js';
import { COMBINED_COLUMNS, participantsRepo } from '../db/repos/participants.js';
import { classGroupOf, combineSegments } from '../domain/scoring/index.js';

/** @typedef {import('../db/repos/participants.js').CombineRow} CombineRow */
/** @typedef {import('../db/repos/participants.js').CombinedColumns} CombinedColumns */
/** @typedef {import('../domain/scoring/combined.js').CombineDriver} CombineDriver */

/**
 * A combined line as the results stream sends it: the stored columns plus each day's best, in day
 * order (0 = no time or not entered that day), for the per-day columns of the board.
 * @typedef {{ id: number, dayBestsMs: number[], dayBestsPaxMs: number[] } & CombinedColumns} CombinedItem
 */

/** @param {CombineRow} row @returns {import('../domain/scoring/combined.js').SegmentBest} */
const segmentOf = (row) => ({
  bestMs: row.bestMs,
  bestPaxMs: row.bestPaxMs,
  paxIndexE4: row.paxIndexE4,
  classKey: classGroupOf(row),
});

/**
 * Each driver to combine on day `k` (1-based): the day's entries with their chains back to day 1,
 * then the drivers of earlier days who have no entry on the next day, so the places allow for
 * them too.
 * @param {CombineRow[][]} days every day's rows, day 1 first
 * @param {number} k
 * @returns {{ driver: CombineDriver, rows: (CombineRow | null)[] }[]}
 */
export function driversForDay(days, k) {
  const byId = days.map((rows) => new Map(rows.map((r) => [r.id, r])));
  /** @param {CombineRow} last @param {number} lastDay 1-based day of `last` */
  const chain = (last, lastDay) => {
    /** @type {(CombineRow | null)[]} */
    const rows = Array.from({ length: k }, () => null);
    rows[lastDay - 1] = last;
    let cur = last;
    for (let d = lastDay - 1; d >= 1 && cur.previousDayParticipantId !== null; d--) {
      const prev = byId[d - 1].get(cur.previousDayParticipantId);
      if (!prev) break;
      rows[d - 1] = prev;
      cur = prev;
    }
    return rows;
  };
  /** @param {CombineRow} last @param {(CombineRow | null)[]} rows */
  const driver = (last, rows) => ({
    driver: {
      id: last.id,
      carNumber: last.carNumber,
      className: last.className,
      paxClass: last.paxClass,
      isFun: last.isFun,
      isLadies: last.isLadies,
      segments: rows.map((r) => (r ? segmentOf(r) : null)),
    },
    rows,
  });
  const out = days[k - 1].map((r) => driver(r, chain(r, k)));
  for (let j = k - 1; j >= 1; j--) {
    const continued = new Set(days[j].map((r) => r.previousDayParticipantId));
    for (const r of days[j - 1]) {
      if (!continued.has(r.id)) out.push(driver(r, chain(r, j)));
    }
  }
  return out;
}

/** @param {{ db: import('../db/sqlite.js').Db }} deps */
export function createCombiner({ db }) {
  const multiDay = multiDayRepo(db);
  const participants = participantsRepo(db);
  const events = eventsRepo(db);

  return {
    /**
     * Clears the combined results of the events that are no longer day 2 or later of a multi-day
     * event (after a day was unlinked or deleted: the day itself, and a day that became day 1 or
     * lost its group). Returns the ids of events whose entries had any.
     * @param {readonly number[]} eventIds
     * @returns {number[]}
     */
    clearNonDays(eventIds) {
      return eventIds.filter((id) => {
        const event = events.getById(id);
        if (event && event.multiDayId !== null && event.dayNumber > 1) return false;
        return participants.clearCombined(id) > 0;
      });
    },

    /**
     * Combines the days of a multi-day event from day `fromDay` on and saves what changed.
     * Returns, by event id, the lines that changed (whole combined lines). A line also counts as
     * changed when one of its days' entries is in `movedIds` (its best moved), so viewers get the
     * new day bests even when no stored total or place moved.
     * @param {number} multiDayId
     * @param {{ fromDay?: number, movedIds?: ReadonlySet<number> }} [options]
     * @returns {Map<number, CombinedItem[]>}
     */
    recombine(multiDayId, { fromDay = 2, movedIds } = {}) {
      /** @type {Map<number, CombinedItem[]>} */
      const changed = new Map();
      const group = multiDay.getById(multiDayId);
      if (!group) return changed;
      const days = group.days.map((d) => participants.combineRows(d.eventId));
      for (let k = Math.max(2, fromDay); k <= days.length; k++) {
        const drivers = driversForDay(days, k);
        const results = combineSegments({
          drivers: drivers.map((d) => d.driver),
          segmentCount: k,
          rules: { missingSegment: group.missingDay },
        });
        /** @type {CombinedItem[]} */
        const items = [];
        const today = days[k - 1].length;
        for (let i = 0; i < today; i++) {
          const r = results[i];
          const row = days[k - 1][i];
          /** @type {CombinedColumns} */
          const next = {
            combinedMs: r.combinedMs,
            combinedPaxMs: r.combinedPaxMs,
            combinedDays: r.combinedSegments,
            rankCombinedOverall: r.rankCombinedOverall,
            diffCombinedOverallMs: r.diffCombinedOverallMs,
            diffPrevCombinedOverallMs: r.diffPrevCombinedOverallMs,
            rankCombinedPax: r.rankCombinedPax,
            diffCombinedPaxMs: r.diffCombinedPaxMs,
            diffPrevCombinedPaxMs: r.diffPrevCombinedPaxMs,
            rankCombinedClass: r.rankCombinedClass,
            diffCombinedClassMs: r.diffCombinedClassMs,
            diffPrevCombinedClassMs: r.diffPrevCombinedClassMs,
            combinedFlags: r.combinedFlags,
          };
          const rows = drivers[i].rows;
          const same = COMBINED_COLUMNS.every(([key]) => row[key] === next[key]);
          if (same && !rows.some((x) => x && movedIds?.has(x.id))) continue;
          if (!same) {
            participants.saveCombined(row.id, next);
            Object.assign(row, next);
          }
          items.push({
            id: row.id,
            ...next,
            dayBestsMs: rows.map((x) => x?.bestMs ?? 0),
            dayBestsPaxMs: rows.map((x) => x?.bestPaxMs ?? 0),
          });
        }
        if (items.length > 0) changed.set(group.days[k - 1].eventId, items);
      }
      return changed;
    },

    /**
     * Each entry's best on every day up to this one, by entry id, for an event that is day 2 or
     * later (empty otherwise): the per-day columns of the combined board.
     * @param {{ multiDayId: number | null, dayNumber: number }} event
     * @returns {Map<number, { dayBestsMs: number[], dayBestsPaxMs: number[] }>}
     */
    dayBests(event) {
      /** @type {Map<number, { dayBestsMs: number[], dayBestsPaxMs: number[] }>} */
      const out = new Map();
      if (event.multiDayId === null || event.dayNumber < 2) return out;
      const group = multiDay.getById(event.multiDayId);
      if (!group) return out;
      const days = group.days
        .slice(0, event.dayNumber)
        .map((d) => participants.combineRows(d.eventId));
      const today = days[event.dayNumber - 1].length;
      const drivers = driversForDay(days, event.dayNumber).slice(0, today);
      for (const d of drivers) {
        out.set(/** @type {number} */ (d.driver.id), {
          dayBestsMs: d.rows.map((x) => x?.bestMs ?? 0),
          dayBestsPaxMs: d.rows.map((x) => x?.bestPaxMs ?? 0),
        });
      }
      return out;
    },
  };
}
