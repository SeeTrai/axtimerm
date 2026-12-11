// SPDX-License-Identifier: AGPL-3.0-only

// Multi-day events on the screens (phase-14): defaults for Add next day, and which earlier events
// a day can be linked after.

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
