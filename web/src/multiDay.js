// SPDX-License-Identifier: AGPL-3.0-only

// Multi-day events on the screens (phase-14): defaults for Add next day, which earlier events a
// day can be linked after, and each entry's entry on the day before.

import { formatMs } from './timeKeeper.js';

/** The day after a YYYY-MM-DD date. @param {string} date */
export function nextDate(date) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * What the Add next day form starts with.
 * @param {{ name: string, date: string }} event
 * @param {{ name: string, days: readonly unknown[] } | null} multiDay
 */
export function nextDayDefaults(event, multiDay) {
  const groupName = multiDay?.name ?? event.name;
  const dayNumber = (multiDay?.days.length ?? 1) + 1;
  return {
    multiDayName: groupName,
    name: `${groupName} Day ${dayNumber}`,
    date: nextDate(event.date),
  };
}

/**
 * Events this one can follow as the next day: the same season, an earlier date, and either not a
 * day yet or the last day of their multi-day event. Newest first.
 * @template {{ id: number, seasonId: number, date: string, multiDayId: number | null, dayNumber: number }} E
 * @param {E} event
 * @param {readonly E[]} events The club's events.
 * @returns {E[]}
 */
export function linkCandidates(event, events) {
  /** @type {Map<number, number>} */
  const lastDay = new Map();
  for (const e of events) {
    if (e.multiDayId !== null) {
      lastDay.set(e.multiDayId, Math.max(lastDay.get(e.multiDayId) ?? 0, e.dayNumber));
    }
  }
  return events
    .filter(
      (e) =>
        e.id !== event.id &&
        e.seasonId === event.seasonId &&
        e.date < event.date &&
        (e.multiDayId === null || lastDay.get(e.multiDayId) === e.dayNumber),
    )
    .sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
}

/** The class group results place an entry in: its PAX class, else its class without `:`. */
const classGroup = (/** @type {{ className: string, paxClass: string }} */ e) =>
  e.paxClass || e.className.replaceAll(':', '');

/**
 * What registration shows of an entry's entry on the day before: "#17 SS · 46.123", and whether
 * the class group changed (then the combined class result can't place it).
 * @param {{ className: string, paxClass: string }} entry
 * @param {{ carNumber: string, className: string, paxClass: string, bestMs: number } | undefined} previous
 */
export function previousDayLine(entry, previous) {
  if (!previous) return { text: '', changedClass: false };
  const parts = [`#${previous.carNumber}`, previous.className];
  if (previous.bestMs > 0) parts.push(formatMs(previous.bestMs));
  return {
    text: parts.join(' · '),
    changedClass: classGroup(entry) !== classGroup(previous),
  };
}

/**
 * The entries of the day before an entry may be linked to: the ones no other entry of this day
 * is linked to, plus its own. By car number.
 * @template {{ id: number, carNumber: string }} P
 * @param {readonly P[]} previous
 * @param {readonly { id: number, previousDayParticipantId: number | null }[]} entries This day's.
 * @param {number | null} entryId The entry being edited.
 * @returns {P[]}
 */
export function linkOptions(previous, entries, entryId) {
  const taken = new Set(
    entries.flatMap((e) =>
      e.id !== entryId && e.previousDayParticipantId !== null ? [e.previousDayParticipantId] : [],
    ),
  );
  return previous
    .filter((p) => !taken.has(p.id))
    .sort((a, b) => a.carNumber.localeCompare(b.carNumber, undefined, { numeric: true }));
}

/** The combined boards' tabs on the results page of day 2 and later (phase-14 P14.5). */
export const COMBINED_TABS = Object.freeze([
  { key: 'combined', label: 'Combined' },
  { key: 'combined-pax', label: 'Combined PAX' },
  { key: 'combined-class', label: 'Combined class' },
]);

/** @typedef {import('./api/events.js').CombinedLine} CombinedLine */

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** `combinedFlags` bits, as the server sets them. */
export const CHANGED_CLASS = 1;

/**
 * Placed drivers first by place, then the rest: more days with a time first, then time, then car.
 * @param {readonly CombinedLine[]} lines
 * @param {(l: CombinedLine) => number} rankOf
 * @param {(l: CombinedLine) => number} [timeOf]
 */
function byPlace(lines, rankOf, timeOf = (l) => l.combinedMs) {
  return [...lines].sort(
    (a, b) =>
      (rankOf(a) || Number.POSITIVE_INFINITY) - (rankOf(b) || Number.POSITIVE_INFINITY) ||
      b.combinedDays - a.combinedDays ||
      (timeOf(a) || Number.POSITIVE_INFINITY) - (timeOf(b) || Number.POSITIVE_INFINITY) ||
      collator.compare(a.carNumber, b.carNumber),
  );
}

/**
 * The combined overall or PAX board in order.
 * @param {readonly CombinedLine[]} lines
 * @param {'combined' | 'combined-pax'} tab
 */
export const combinedOrder = (lines, tab) =>
  tab === 'combined-pax'
    ? byPlace(
        lines,
        (l) => l.rankCombinedPax,
        (l) => l.combinedPaxMs,
      )
    : byPlace(lines, (l) => l.rankCombinedOverall);

/**
 * The combined class board: a group per class key (PAX class, else class), each in place order. A
 * group of a PAX class is on PAX time, as on a single day.
 * @param {readonly CombinedLine[]} lines
 */
export function combinedClassGroups(lines) {
  /** @type {Map<string, CombinedLine[]>} */
  const groups = new Map();
  for (const l of lines) {
    const key = l.paxClass || l.className.replaceAll(':', '');
    const list = groups.get(key);
    if (list) list.push(l);
    else groups.set(key, [l]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => collator.compare(a, b))
    .map(([key, list]) => {
      const usesPax = list.some((l) => l.paxClass !== '');
      return {
        key,
        usesPax,
        lines: byPlace(
          list,
          (l) => l.rankCombinedClass,
          (l) => (usesPax ? l.combinedPaxMs : l.combinedMs),
        ),
      };
    });
}

/**
 * Whether a combined board has anything to show yet: a time on any day.
 * @param {{ lines: readonly CombinedLine[] } | null} board
 */
export const hasCombinedTimes = (board) => board?.lines.some((l) => l.combinedDays > 0) ?? false;

/**
 * A gap for the combined board: "+1.234", or "" for the leader and unplaced drivers.
 * @param {number} rank
 * @param {number} diffMs
 */
export const combinedGap = (rank, diffMs) => (rank > 1 && diffMs > 0 ? `+${formatMs(diffMs)}` : '');
