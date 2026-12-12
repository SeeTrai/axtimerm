// SPDX-License-Identifier: AGPL-3.0-only

// Conversions between the event form (text, as typed) and the API body. The cone penalty is typed
// in seconds and stored in milliseconds (AGENTS.md rule 3). Kept apart from the Vue files so they
// can be tested with Node.

/** @typedef {import('./api/events.js').Event} Event */

/**
 * @typedef {object} EventForm
 * @property {string} name
 * @property {string} date YYYY-MM-DD
 * @property {string} seasonId
 * @property {string} eventNumber
 * @property {boolean} countsForPoints
 * @property {string} locationName
 * @property {string} sessions
 * @property {string} conePenaltySeconds
 * @property {string} maxRunsPerDriver
 * @property {string} numberOfSplits
 * @property {'basic' | 'advanced'} coneCounterMode
 * @property {boolean} uniqueNumberPerClass
 * @property {string} courseDesigner
 * @property {boolean} [resultsSettled] Only on an event whose results are settled, to reopen them.
 */

/** @typedef {{ id?: number, name: string, color: string, label: string }} RunGroupRow */

/** rm's seven run groups, used for new groups' colors in turn. Same as the server's defaults. */
export const RUN_GROUP_COLORS = Object.freeze([
  '#d32f2f',
  '#1976d2',
  '#388e3c',
  '#fbc02d',
  '#f57c00',
  '#7b1fa2',
  '#0097a7',
]);

/**
 * An event as form values, or a new event's defaults.
 * @param {Event | null} event
 * @param {{ seasonId?: number, conePenaltyMs?: number, uniqueNumberPerClass?: boolean, date?: string }} [defaults]
 * @returns {EventForm}
 */
export function toEventForm(event, defaults = {}) {
  return {
    name: event?.name ?? '',
    date: event?.date ?? defaults.date ?? '',
    seasonId: String(event?.seasonId ?? defaults.seasonId ?? ''),
    eventNumber: String(event?.eventNumber ?? 0),
    countsForPoints: event?.countsForPoints ?? true,
    locationName: event?.locationName ?? '',
    sessions: String(event?.sessions ?? 1),
    conePenaltySeconds: String((event?.conePenaltyMs ?? defaults.conePenaltyMs ?? 2000) / 1000),
    maxRunsPerDriver: String(event?.maxRunsPerDriver ?? 0),
    numberOfSplits: String(event?.numberOfSplits ?? 0),
    coneCounterMode: event?.coneCounterMode ?? 'advanced',
    uniqueNumberPerClass: event?.uniqueNumberPerClass ?? defaults.uniqueNumberPerClass ?? false,
    courseDesigner: event?.courseDesigner ?? '',
    // Present but undefined when not settled, so saving a reopened event hides the choice.
    resultsSettled: event?.resultsSettled || undefined,
  };
}

/**
 * Form values → API body, with field errors for numbers that aren't numbers. The server checks
 * ranges again.
 * @param {EventForm} form
 * @returns {{ body: Record<string, unknown>, errors: Record<string, string> }}
 */
export function fromEventForm(form) {
  /** @type {Record<string, string>} */
  const errors = {};
  /** @param {string} field @param {string} text @param {number} min @param {number} max @param {string} message */
  const whole = (field, text, min, max, message) => {
    const value = Number(text.trim());
    if (text.trim() === '' || !Number.isInteger(value) || value < min || value > max) {
      errors[field] = message;
      return 0;
    }
    return value;
  };
  const seconds = Number(form.conePenaltySeconds.trim().replace(',', '.'));
  let conePenaltyMs = 0;
  if (
    form.conePenaltySeconds.trim() === '' ||
    !Number.isFinite(seconds) ||
    seconds < 0 ||
    seconds > 10
  ) {
    errors.conePenaltyMs = 'Enter 0 to 10 seconds, for example 2';
  } else {
    conePenaltyMs = Math.round(seconds * 1000);
  }
  if (form.name.trim() === '') errors.name = 'Enter a name';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) errors.date = 'Choose the date';
  if (form.seasonId === '') errors.seasonId = 'Choose a season';
  const body = {
    name: form.name.trim(),
    date: form.date,
    seasonId: Number(form.seasonId),
    eventNumber: whole('eventNumber', form.eventNumber, 0, 99, 'Enter 0 to 99'),
    countsForPoints: form.countsForPoints,
    locationName: form.locationName.trim(),
    sessions: whole('sessions', form.sessions, 1, 10, 'Enter 1 to 10 sessions'),
    conePenaltyMs,
    maxRunsPerDriver: whole(
      'maxRunsPerDriver',
      form.maxRunsPerDriver,
      0,
      99,
      'Enter 0 (no limit) to 99',
    ),
    numberOfSplits: whole('numberOfSplits', form.numberOfSplits, 0, 5, 'Enter 0 to 5'),
    coneCounterMode: form.coneCounterMode,
    uniqueNumberPerClass: form.uniqueNumberPerClass,
    courseDesigner: form.courseDesigner.trim(),
    ...(form.resultsSettled === undefined ? {} : { resultsSettled: form.resultsSettled }),
  };
  return { body, errors };
}

/**
 * Only the fields that differ from the event, for a PATCH.
 * @param {Event} event
 * @param {Record<string, unknown>} body
 * @returns {Record<string, unknown>}
 */
export function changedFields(event, body) {
  return Object.fromEntries(
    Object.entries(body).filter(([key, value]) => /** @type {any} */ (event)[key] !== value),
  );
}

/** @param {import('./api/events.js').RunGroup[]} groups @returns {RunGroupRow[]} */
export function toRunGroupRows(groups) {
  return groups.map(({ id, name, color, label }) => ({ id, name, color, label }));
}

/**
 * A new run group, with the next unused default color.
 * @param {readonly RunGroupRow[]} rows
 * @returns {RunGroupRow}
 */
export function blankRunGroup(rows) {
  const used = new Set(rows.map((r) => r.color.toLowerCase()));
  const color = RUN_GROUP_COLORS.find((c) => !used.has(c)) ?? RUN_GROUP_COLORS[rows.length % 7];
  return { name: `Group ${rows.length + 1}`, color, label: String(rows.length + 1) };
}

/**
 * Club home order: upcoming events first (soonest first), then past ones (latest first).
 * @template {{ date: string }} T
 * @param {readonly T[]} events
 * @param {string} today YYYY-MM-DD
 * @returns {{ upcoming: T[], past: T[] }}
 */
export function splitByDate(events, today) {
  const upcoming = events
    .filter((e) => e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const past = events.filter((e) => e.date < today).sort((a, b) => b.date.localeCompare(a.date));
  return { upcoming, past };
}

/**
 * '2026-05-03' → 'Sun, May 3, 2026' in the device's language.
 * @param {string} date
 * @param {string} [locale]
 * @returns {string}
 */
export function formatEventDate(date, locale) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
