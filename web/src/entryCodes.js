// SPDX-License-Identifier: AGPL-3.0-only

// Scanning the entry code on a car label (issue #157) on the Car Queuer and driver check-in. A
// USB or Bluetooth scanner types the code like a keyboard and presses Enter, so a scan arrives as
// typed text; these helpers tell a scan from a search and find the entry it names.

import { looksLikeEntryCode, parseEntryCode } from '../../server/src/domain/entryCode.js';

/**
 * @template {{ id: number, entryCode?: string }} T
 * @typedef {{ kind: 'found', entry: T } | { kind: 'other-event' } | { kind: 'not-registered' } | { kind: 'unreadable' }} ScanResult
 */

/**
 * The code at the end of typed text, if it ends with one: a scan can start after digits the
 * queuer had already typed, and those are dropped. `null` when the text isn't a scan.
 * @param {string} text
 * @returns {string | null}
 */
export function scannedCode(text) {
  const at = text.toLowerCase().lastIndexOf('axt');
  if (at < 0) return null;
  const tail = text.slice(at).trim();
  return looksLikeEntryCode(tail) ? tail : null;
}

/**
 * What a scan names in this event's entry list, or `null` when the text isn't a scan at all
 * (an ordinary search).
 * @template {{ id: number, entryCode?: string }} T
 * @param {readonly T[]} items
 * @param {number} eventId
 * @param {string} text
 * @returns {ScanResult<T> | null}
 */
export function findByEntryCode(items, eventId, text) {
  const tail = scannedCode(text);
  if (tail === null) return null;
  const code = parseEntryCode(tail);
  if (!code) return { kind: 'unreadable' };
  if (code.eventId !== eventId) return { kind: 'other-event' };
  // A different check is an old label: that entry was removed and its id given to a new one.
  const entry = items.find((e) => e.id === code.participantId && e.entryCode === code.code);
  return entry ? { kind: 'found', entry } : { kind: 'not-registered' };
}

/** What to tell the person scanning when a code finds nobody. */
export const SCAN_REFUSALS = Object.freeze({
  'other-event': 'That code is for another event',
  'not-registered': 'That driver isn’t registered for this event',
  unreadable: 'Didn’t recognise that code',
});
