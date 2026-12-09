// SPDX-License-Identifier: AGPL-3.0-only

// "Run groups by class" (phase-03 P3.5, rm's event_rungroupbyclass): each class of the season can
// be given a run group for one event. New registrations pick it up (P3.3), and applying it moves
// the drivers already registered.

/** @typedef {{ className: string, runGroupId: number }} ClassRunGroup */
/** @typedef {{ id: number, className: string, runGroupId: number | null }} GroupedEntry */

/** @param {string} name */
const key = (name) => name.trim().toLowerCase();

/**
 * Which entries change run group when the class assignments are applied. Only entries whose class
 * has an assignment move; drivers in unassigned classes keep the group they have, including one
 * set by hand. (rm reset everyone, and cleared the group of drivers in unassigned classes;
 * rm-findings.md §2.)
 * @param {readonly GroupedEntry[]} entries
 * @param {readonly ClassRunGroup[]} assignments
 * @returns {{ id: number, runGroupId: number }[]}
 */
export function planApplyClassRunGroups(entries, assignments) {
  const byClass = new Map(assignments.map((a) => [key(a.className), a.runGroupId]));
  /** @type {{ id: number, runGroupId: number }[]} */
  const changes = [];
  for (const entry of entries) {
    const runGroupId = byClass.get(key(entry.className));
    if (runGroupId !== undefined && runGroupId !== entry.runGroupId) {
      changes.push({ id: entry.id, runGroupId });
    }
  }
  return changes;
}

/**
 * How many entries each class and each run group has, for balancing groups.
 * @param {readonly GroupedEntry[]} entries
 * @returns {{ byClass: Record<string, number>, byGroup: Record<string, number> }} `byGroup` is
 *   keyed by run group id, with `none` for entries without a group.
 */
export function runGroupCounts(entries) {
  /** @type {Record<string, number>} */
  const byClass = {};
  /** @type {Record<string, number>} */
  const byGroup = {};
  for (const entry of entries) {
    byClass[entry.className] = (byClass[entry.className] ?? 0) + 1;
    const group = entry.runGroupId === null ? 'none' : String(entry.runGroupId);
    byGroup[group] = (byGroup[group] ?? 0) + 1;
  }
  return { byClass, byGroup };
}
