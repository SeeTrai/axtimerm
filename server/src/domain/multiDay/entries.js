// SPDX-License-Identifier: AGPL-3.0-only

// Which entry on a later day of a multi-day event is which entry on the day before (phase-14,
// P14.2). Links are made when entries are carried over or registered, never guessed at scoring
// time, and a registrar can change them.

import { classGroupOf } from '../scoring/rankings.js';

/**
 * What matching needs of an entry.
 * @typedef {{
 *   id: number,
 *   memberId: number | null,
 *   firstName: string,
 *   lastName: string,
 *   carNumber: string,
 *   isPlaceholder?: boolean,
 * }} MatchEntry
 */

/** @param {string} s */
const norm = (s) => s.trim().toLowerCase();

/**
 * The entry on the day before that this entry is, when exactly one fits: the same member, else
 * the same first name, last name and car number (never an entry of another member). Entries in `taken` (already linked from another
 * entry of this day) and placeholders are never matched. Null when none or several fit.
 * @param {MatchEntry} entry
 * @param {readonly MatchEntry[]} previous The day before's entries.
 * @param {ReadonlySet<number>} taken
 * @returns {number | null}
 */
export function matchPreviousDay(entry, previous, taken) {
  if (entry.isPlaceholder) return null;
  // Two different members are never the same driver, whatever their names.
  const open = previous.filter(
    (p) =>
      !taken.has(p.id) &&
      !p.isPlaceholder &&
      (p.memberId === null || entry.memberId === null || p.memberId === entry.memberId),
  );
  if (entry.memberId !== null) {
    // Count the member's entries before leaving out the linked ones: with two cars, the second
    // must still be told apart by number once the first is linked.
    const byMember = previous.filter((p) => !p.isPlaceholder && p.memberId === entry.memberId);
    if (byMember.length === 1) return taken.has(byMember[0].id) ? null : byMember[0].id;
    // A member with two cars has two entries: the car number tells them apart (the member already
    // says who it is, so a corrected name doesn't matter).
    if (byMember.length > 1) {
      const sameCar = byMember.filter((p) => norm(p.carNumber) === norm(entry.carNumber));
      return sameCar.length === 1 && !taken.has(sameCar[0].id) ? sameCar[0].id : null;
    }
  }
  return onlyOne(open, entry);
}

/**
 * @param {readonly MatchEntry[]} list
 * @param {MatchEntry} entry
 */
function onlyOne(list, entry) {
  const found = list.filter(
    (p) =>
      norm(p.firstName) === norm(entry.firstName) &&
      norm(p.lastName) === norm(entry.lastName) &&
      norm(p.carNumber) === norm(entry.carNumber),
  );
  return found.length === 1 ? found[0].id : null;
}

/**
 * An entry as carry-over reads it.
 * @typedef {MatchEntry & {
 *   previousDayParticipantId: number | null,
 *   className: string,
 *   paxClass: string,
 * }} CarryEntry
 */

/**
 * What carrying the day before's entries into this day does: entries of this day that are the
 * same driver as an unlinked entry of the day before get linked; every other entry of the day
 * before (not a placeholder, not linked yet) gets a new entry here. Pure: the caller writes it.
 * @template {CarryEntry} P
 * @param {readonly P[]} previous The day before's entries.
 * @param {readonly CarryEntry[]} current This day's entries.
 * @returns {{ link: { id: number, previousId: number }[], create: P[] }}
 */
export function planCarryOver(previous, current) {
  const taken = new Set(
    current.flatMap((c) =>
      c.previousDayParticipantId === null ? [] : [c.previousDayParticipantId],
    ),
  );
  /** @type {{ id: number, previousId: number }[]} */
  const link = [];
  for (const entry of current) {
    if (entry.previousDayParticipantId !== null) continue;
    const previousId = matchPreviousDay(entry, previous, taken);
    if (previousId === null) continue;
    taken.add(previousId);
    link.push({ id: entry.id, previousId });
  }
  const create = previous.filter((p) => !p.isPlaceholder && !taken.has(p.id));
  return { link, create };
}

/**
 * Whether an entry is in another class group than its entry on the day before: the combined class
 * result can't place it (phase-14 "Class changes between days"). A different class with the same
 * PAX class is not a change.
 * @param {{ className: string, paxClass: string }} entry
 * @param {{ className: string, paxClass: string }} previous
 */
export function changedClass(entry, previous) {
  return classGroupOf(entry) !== classGroupOf(previous);
}
