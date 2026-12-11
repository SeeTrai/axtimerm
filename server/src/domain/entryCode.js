// SPDX-License-Identifier: AGPL-3.0-only

// Entry codes (issue #157): the short text in the QR code on a driver's car label, which the Car
// Queuer and driver check-in scan to find that exact entry. It names the event and the entry
// (participant) id: `AXT-12-345` is entry 345 of event 12. Entry ids are unique across events, so
// the event part is there to refuse a label from another event with a clear message, even before
// asking the server.
//
// Why ids and not a random token: the queue is a convenience the Time Keeper sees and can fix,
// the entry list is already public, and the security bar is "stop snoopy people and cheaters"
// (AGENTS.md §10), so a guessable code gains a cheater nothing. Ids need no new column, survive a
// backup or a standby copy, and keep the code short.
//
// The code is plain ASCII that USB and Bluetooth "keyboard wedge" scanners type as keys followed
// by Enter: capital letters, digits and `-` only (QR alphanumeric mode, so the code is small).
// Scanners can flip case (Caps Lock) or swap `-` for another symbol on a different keyboard
// layout, so reading is lenient about case and the separator.

/** Every entry code starts with this. */
export const ENTRY_CODE_PREFIX = 'AXT';

/** The longest text read as a code; anything longer isn't one. */
const MAX_LENGTH = 40;

/**
 * The code printed for an entry.
 * @param {number} eventId
 * @param {number} participantId
 * @returns {string}
 */
export function formatEntryCode(eventId, participantId) {
  return `${ENTRY_CODE_PREFIX}-${eventId}-${participantId}`;
}

/**
 * Read a scanned or typed code. `null` when the text isn't an entry code at all.
 * @param {string} text
 * @returns {{ eventId: number, participantId: number } | null}
 */
export function parseEntryCode(text) {
  const t = String(text).trim();
  if (t.length > MAX_LENGTH) return null;
  const m = /^axt[-:_/ ]?(\d{1,9})[-:_/ ](\d{1,9})$/i.exec(t);
  if (!m) return null;
  const eventId = Number(m[1]);
  const participantId = Number(m[2]);
  if (eventId < 1 || participantId < 1) return null;
  return { eventId, participantId };
}

/**
 * Whether text starts like an entry code, complete or not: a screen uses it to say "Didn't
 * recognise that code" instead of searching for a driver named "AXT…".
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeEntryCode(text) {
  return /^axt[-:_/ ]?\d/i.test(String(text).trim());
}
