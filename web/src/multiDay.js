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
