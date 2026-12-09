// SPDX-License-Identifier: AGPL-3.0-only

/**
 * @typedef {object} RunGroup
 * @property {number} id
 * @property {number} eventId
 * @property {string} name 'Red'
 * @property {string} color '#d32f2f'
 * @property {string} label Short text shown on screens, e.g. '1'.
 * @property {number} sortOrder
 */

/** @typedef {{ id?: number, name: string, color: string, label?: string }} RunGroupInput */

/** rm's seven default run groups (rm-findings.md §1, "Default run groups"). */
export const DEFAULT_RUN_GROUPS = Object.freeze([
  { name: 'Red', color: '#d32f2f', label: '1' },
  { name: 'Blue', color: '#1976d2', label: '2' },
  { name: 'Green', color: '#388e3c', label: '3' },
  { name: 'Yellow', color: '#fbc02d', label: '4' },
  { name: 'Orange', color: '#f57c00', label: '5' },
  { name: 'Purple', color: '#7b1fa2', label: '6' },
  { name: 'Cyan', color: '#0097a7', label: '7' },
]);

/** @param {import('../sqlite.js').Db} db */
export function runGroupsRepo(db) {
  return {
    /** @param {number} eventId @returns {RunGroup[]} */
    list(eventId) {
      return db
        .prepare(
          `SELECT id, event_id, name, color, label, sort_order FROM event_run_groups
           WHERE event_id = ? ORDER BY sort_order, id`,
        )
        .all(eventId)
        .map(toRunGroup);
    },

    /**
     * The run group a class is assigned to on this event ("run groups by class", P3.5), if any.
     * @param {number} eventId
     * @param {string} className
     * @returns {number | null}
     */
    groupForClass(eventId, className) {
      const row = db
        .prepare(
          `SELECT run_group_id FROM event_class_run_groups
           WHERE event_id = ? AND class_name = ? COLLATE NOCASE`,
        )
        .get(eventId, className);
      return row ? Number(row.run_group_id) : null;
    },

    /**
     * The event's class → run group assignments (P3.5), by class name.
     * @param {number} eventId
     * @returns {{ className: string, runGroupId: number }[]}
     */
    listClassGroups(eventId) {
      return db
        .prepare(
          `SELECT class_name, run_group_id FROM event_class_run_groups
           WHERE event_id = ? ORDER BY class_name COLLATE NOCASE`,
        )
        .all(eventId)
        .map((row) => ({
          className: String(row.class_name),
          runGroupId: Number(row.run_group_id),
        }));
    },

    /**
     * Replace the event's class → run group assignments. Classes left out have none.
     * @param {number} eventId
     * @param {readonly { className: string, runGroupId: number }[]} items
     * @returns {{ className: string, runGroupId: number }[]}
     */
    replaceClassGroups(eventId, items) {
      return db.transaction(() => {
        db.prepare('DELETE FROM event_class_run_groups WHERE event_id = ?').run(eventId);
        const insert = db.prepare(
          'INSERT INTO event_class_run_groups (event_id, class_name, run_group_id) VALUES (?, ?, ?)',
        );
        for (const item of items) insert.run(eventId, item.className, item.runGroupId);
        return this.listClassGroups(eventId);
      });
    },

    /**
     * Replace the event's run groups with this list, in this order. Groups that keep their `id`
     * are updated in place, so drivers already in them stay there; groups left out are deleted
     * (their drivers end up with no run group).
     * @param {number} eventId
     * @param {readonly RunGroupInput[]} groups
     * @returns {RunGroup[]}
     */
    replaceAll(eventId, groups) {
      return db.transaction(() => {
        const existing = new Set(this.list(eventId).map((g) => g.id));
        const kept = new Set();
        const update = db.prepare(
          'UPDATE event_run_groups SET name = ?, color = ?, label = ?, sort_order = ? WHERE id = ?',
        );
        const insert = db.prepare(
          `INSERT INTO event_run_groups (event_id, name, color, label, sort_order)
           VALUES (?, ?, ?, ?, ?)`,
        );
        groups.forEach((group, index) => {
          const label = group.label ?? '';
          if (group.id !== undefined && existing.has(group.id)) {
            update.run(group.name, group.color, label, index, group.id);
            kept.add(group.id);
          } else {
            insert.run(eventId, group.name, group.color, label, index);
          }
        });
        const remove = db.prepare('DELETE FROM event_run_groups WHERE id = ?');
        for (const id of existing) if (!kept.has(id)) remove.run(id);
        return this.list(eventId);
      });
    },
  };
}

/** @param {Record<string, any>} row @returns {RunGroup} */
function toRunGroup(row) {
  return {
    id: Number(row.id),
    eventId: Number(row.event_id),
    name: row.name,
    color: row.color,
    label: row.label,
    sortOrder: Number(row.sort_order),
  };
}
