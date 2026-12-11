// SPDX-License-Identifier: AGPL-3.0-only

// Entry codes (issue #157): the short text in the QR code on a driver's car label, which the Car
// Queuer and driver check-in scan to find that exact entry. It names the event, the entry
// (participant) id and a check: `AXT-12-345-0A7QK` is entry 345 of event 12. Entry ids are unique
// across events, so the event part is there to refuse a label from another event with a clear
// message, even before asking the server. The check comes from when the entry was created:
// SQLite gives a deleted entry's id to the next new one when it was the newest, so without it a
// label printed for a removed entry would find whoever registered next. Five base-36 characters
// cover 36^5 ms, about 16.8 hours: an id given out again within that time always gets another
// check, and after that the odds of the same check are one in 60 million.
//
// Why ids and not a random token: the queue is a convenience the Time Keeper sees and can fix,
// the entry list is already public, and the security bar is "stop snoopy people and cheaters"
// (AGENTS.md §10), so a guessable code gains a cheater nothing. Ids and the creation time need no
// new column, survive a backup or a standby copy, and keep the code short.
//
// The code is plain ASCII that USB and Bluetooth "keyboard wedge" scanners type as keys followed
// by Enter: capital letters, digits and `-` only (QR alphanumeric mode, so the code is small).
// Scanners can flip case (Caps Lock) or swap `-` for another symbol on a different keyboard
// layout, so reading is lenient about case and the separator.

/** Every entry code starts with this. */
export const ENTRY_CODE_PREFIX = 'AXT';

/** The longest text read as a code; anything longer isn't one. */
const MAX_LENGTH = 40;

/** Base 36, five characters: 60,466,176 values (ms, about 16.8 hours). */
const CHECK_LENGTH = 5;
const CHECK_RANGE = 36 ** CHECK_LENGTH;

/**
 * The check part of an entry's code, from when the entry was created (epoch ms).
 * @param {number} createdAt
 * @returns {string}
 */
export function entryCheck(createdAt) {
  const n = ((Math.trunc(createdAt) % CHECK_RANGE) + CHECK_RANGE) % CHECK_RANGE;
  return n.toString(36).toUpperCase().padStart(CHECK_LENGTH, '0');
}

/**
 * The code printed for an entry.
 * @param {{ eventId: number, id: number, createdAt: number }} entry
 * @returns {string}
 */
export function formatEntryCode({ eventId, id, createdAt }) {
  return `${ENTRY_CODE_PREFIX}-${eventId}-${id}-${entryCheck(createdAt)}`;
}

/**
 * Read a scanned or typed code. `null` when the text isn't a whole entry code. `code` is the
 * code as RM prints it, to compare with an entry's `entryCode`.
 * @param {string} text
 * @returns {{ eventId: number, participantId: number, code: string } | null}
 */
export function parseEntryCode(text) {
  const t = String(text).trim();
  if (t.length > MAX_LENGTH) return null;
  const m = /^axt[-:_/ ]?(\d{1,9})[-:_/ ](\d{1,9})[-:_/ ]([0-9a-z]{5})$/i.exec(t);
  if (!m) return null;
  const eventId = Number(m[1]);
  const participantId = Number(m[2]);
  if (eventId < 1 || participantId < 1) return null;
  const code = `${ENTRY_CODE_PREFIX}-${eventId}-${participantId}-${m[3].toUpperCase()}`;
  return { eventId, participantId, code };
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
