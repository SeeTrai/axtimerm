// SPDX-License-Identifier: AGPL-3.0-only

// Printable pages (phase-03 P3.8): car labels, the registration sheet, the check-in list and the
// worker assignment sheet. Pure helpers, kept out of the .vue file so they can be unit tested.

import { byCarNumber } from './registration.js';

/** @typedef {import('./api/participants.js').Participant} Participant */

/** What can be printed, in the order the page offers them. */
export const PRINTABLES = Object.freeze([
  { value: 'labels', label: 'Car labels' },
  { value: 'registration', label: 'Registration sheet' },
  { value: 'checkin', label: 'Check-in list' },
  { value: 'workers', label: 'Worker assignments' },
]);

/**
 * By last name, first name (`name`) or by car number (`number`).
 * @param {readonly Participant[]} items
 * @param {'name' | 'number'} by
 * @returns {Participant[]}
 */
export function sortForPrint(items, by) {
  const byName = (/** @type {Participant} */ a, /** @type {Participant} */ b) =>
    a.lastName.localeCompare(b.lastName, undefined, { sensitivity: 'base' }) ||
    a.firstName.localeCompare(b.firstName, undefined, { sensitivity: 'base' }) ||
    byCarNumber(a, b);
  return [...items].sort(by === 'name' ? byName : byCarNumber);
}

/**
 * The three lines of a car label, as rm printed them: driver, class and number, club and date.
 * @param {Participant} entry
 * @param {{ clubShort: string, date: string }} where `date` already formatted for display.
 * @returns {[string, string, string]}
 */
export function labelLines(entry, { clubShort, date }) {
  return [
    `${entry.firstName} ${entry.lastName}`,
    `${entry.className} ${entry.carNumber}`,
    `${clubShort.toUpperCase()} ${date}`,
  ];
}

/**
 * Split labels into pages of a label sheet (30 a page for the common 3 × 10 sheets).
 * @template T
 * @param {readonly T[]} items
 * @param {number} perPage
 * @returns {T[][]}
 */
export function pages(items, perPage) {
  /** @type {T[][]} */
  const out = [];
  for (let i = 0; i < items.length; i += perPage) out.push(items.slice(i, i + perPage));
  return out;
}

/**
 * The page that prints one driver's label as soon as it opens ("Save & print label").
 * @param {string} clubShort
 * @param {number} eventId
 * @param {number} entryId
 * @returns {string}
 */
export const labelUrl = (clubShort, eventId, entryId) =>
  `/c/${encodeURIComponent(clubShort)}/events/${eventId}/print?kind=labels&entry=${entryId}&auto=1`;
