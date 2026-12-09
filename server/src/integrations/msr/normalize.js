// SPDX-License-Identifier: AGPL-3.0-only

// MotorsportReg answers → RM shapes (phase 11). Pure: no I/O, no clock (callers pass `today`).
// MSR's field names come from its API and from what rm read (lib/msr.js); anything missing or
// of the wrong type becomes an empty value instead of failing the whole list.

/**
 * @typedef {object} MsrEvent
 * @property {string} id MSR's event id.
 * @property {string} name
 * @property {string} start `YYYY-MM-DD`, or '' when MSR gave none.
 * @property {string} end
 * @property {string} venue Venue name and city, as one line.
 * @property {string} type
 * @property {boolean} upcoming Ends today or later, or has no date.
 */

/** @param {unknown} value @returns {string} */
export function text(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** @param {unknown} value @returns {Record<string, unknown>} */
function obj(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : {};
}

/**
 * The date part of an MSR date (`2026-05-17`, `2026-05-17T08:00:00-04:00`).
 * @param {unknown} value
 */
function datePart(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text(value));
  return match ? match[1] : '';
}

/**
 * The organization's events, soonest first from `today`: events that end today or later, in
 * date order, then past ones, newest first. Entries without an id are dropped.
 * @param {readonly unknown[]} raw
 * @param {string} today `YYYY-MM-DD`
 * @returns {MsrEvent[]}
 */
export function toMsrEvents(raw, today) {
  /** @type {MsrEvent[]} */
  const events = [];
  for (const item of raw) {
    const e = obj(item);
    const id = text(e.id);
    if (!id) continue;
    const venue = obj(e.venue);
    const start = datePart(e.start);
    events.push({
      id,
      name: text(e.name) || 'Unnamed event',
      start,
      end: datePart(e.end) || start,
      venue: [text(venue.name), text(venue.city)].filter(Boolean).join(', '),
      type: text(e.type),
      upcoming: true,
    });
  }
  for (const e of events) e.upcoming = e.end === '' || e.end >= today;
  const upcoming = events.filter((e) => e.upcoming);
  const past = events.filter((e) => !e.upcoming);
  // Events without a date go after the dated ones.
  const key = (/** @type {MsrEvent} */ e) => e.start || '9999';
  upcoming.sort((a, b) => key(a).localeCompare(key(b)) || a.name.localeCompare(b.name));
  past.sort((a, b) => b.start.localeCompare(a.start) || a.name.localeCompare(b.name));
  return [...upcoming, ...past];
}
