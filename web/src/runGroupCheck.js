// SPDX-License-Identifier: AGPL-3.0-only

// Noticing a run group change the Time Keeper forgot to make. A car queued from another run group
// than the one on course means one of three things: that group's heat is lining up (switch the
// run group, and usually the session), the driver is in the wrong line (move them or send them
// back), or nobody minds (ignore it). Drivers carry a run group but no session, so the run group is
// the only signal. Pure, so it is tested without a browser.

/** Out-of-group cars in a row at the back of the queue that suggest a switch (Chris, 2026-12-08). */
export const SWITCH_AFTER = 2;

/**
 * A "Not yet" answer: the run group suggested and the queued runs of that group it was about.
 * @typedef {{ groupId: number, runIds: number[] }} NotYet
 */

/** Where a Time Keeper's "Ignore" and "Not yet" choices are kept on this computer, per event. */
export const ignoreStorageKey = (/** @type {number} */ eventId) =>
  `axtime.timeKeeper.groupCheck.${eventId}`;

/**
 * Whether a driver in `groupId` is out of group while `currentGroupId` is on course. Nothing is
 * out of group when either is blank: an event without run groups, or a driver without one.
 * @param {number | null | undefined} groupId
 * @param {number | null | undefined} currentGroupId
 */
export function isOutOfGroup(groupId, currentGroupId) {
  return groupId != null && currentGroupId != null && groupId !== currentGroupId;
}

/**
 * The run group to suggest switching to: when the last `inARow` cars in line all belong to the same
 * other group. `groupOf` gives a queued car's driver's run group as it is now (a driver moved to
 * another group since queueing counts in the new one), and cars the Time Keeper chose to ignore
 * don't count either way. `notYet` is the "Not yet" answer: the cars of that group in line then.
 * The suggestion stays hidden until a car of that group not among them joins the back of the line;
 * taking one of them out or reordering them doesn't bring it back.
 * @template {{ id: number, participantId: number }} T
 * @param {T[]} queue In line order, front first.
 * @param {number | null | undefined} currentGroupId
 * @param {(item: T) => number | null | undefined} groupOf
 * @param {{ ignored?: ReadonlySet<number>, notYet?: NotYet | null, inARow?: number }} [options]
 * @returns {{ groupId: number, count: number, runIds: number[] } | null}
 */
export function switchSuggestion(queue, currentGroupId, groupOf, options = {}) {
  const { ignored = new Set(), notYet = null, inARow = SWITCH_AFTER } = options;
  if (currentGroupId == null || inARow < 1) return null;
  const counted = queue.filter((q) => !ignored.has(q.participantId));
  const tail = counted.slice(-inARow);
  if (tail.length < inARow) return null;
  const groupId = groupOf(tail[0]);
  if (groupId == null || !isOutOfGroup(groupId, currentGroupId)) return null;
  if (tail.some((q) => groupOf(q) !== groupId)) return null;
  // The cars of that group in line together at the back: their number goes on the banner, and
  // "Not yet" remembers them.
  /** @type {number[]} */
  const runIds = [];
  for (let i = counted.length - 1; i >= 0 && groupOf(counted[i]) === groupId; i--) {
    runIds.unshift(counted[i].id);
  }
  if (notYet && notYet.groupId === groupId) {
    const seen = new Set(notYet.runIds);
    if (runIds.every((id) => seen.has(id))) return null;
  }
  return { groupId, count: runIds.length, runIds };
}

/**
 * The session to offer with a run group switch: the next one, as a new run group usually means a
 * new heat, unless this is already the last session. The Time Keeper can change it in the dialog.
 * @param {{ currentSession: number, sessions: number }} event
 */
export function suggestedSession(event) {
  return Math.min(event.currentSession + 1, Math.max(event.sessions, event.currentSession));
}

/**
 * What a Time Keeper chose for this event: drivers whose group no longer gets flagged, and the
 * last "Not yet". Anything unreadable starts afresh.
 * @param {string | null | undefined} raw
 * @returns {{ ignored: number[], notYet: NotYet | null }}
 */
export function parseGroupCheck(raw) {
  const empty = { ignored: [], notYet: null };
  if (!raw) return empty;
  try {
    const data = JSON.parse(raw);
    const ignored = Array.isArray(data?.ignored)
      ? data.ignored.filter((/** @type {unknown} */ id) => Number.isInteger(id))
      : [];
    const n = data?.notYet;
    const notYet =
      n && Number.isInteger(n.groupId) && Array.isArray(n.runIds)
        ? {
            groupId: n.groupId,
            runIds: n.runIds.filter((/** @type {unknown} */ id) => Number.isInteger(id)),
          }
        : null;
    return { ignored, notYet };
  } catch {
    return empty;
  }
}
