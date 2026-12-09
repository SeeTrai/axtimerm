// SPDX-License-Identifier: AGPL-3.0-only

/**
 * @typedef {object} Club
 * @property {number} id
 * @property {string} name
 * @property {string} shortName Lowercase slug used in URLs.
 * @property {boolean} uniqueNumberPerClass Car numbers only need to be unique within a class.
 * @property {number} defaultConePenaltyMs
 * @property {Record<string, unknown>} settings
 * @property {number} createdAt
 * @property {number} updatedAt
 */

const COLUMNS = `id, name, short_name, unique_number_per_class, default_cone_penalty_ms,
  settings_json, created_at, updated_at`;

/** @param {import('../sqlite.js').Db} db */
export function clubsRepo(db) {
  return {
    /**
     * @param {{ name: string, shortName: string, uniqueNumberPerClass?: boolean, defaultConePenaltyMs?: number }} club
     * @returns {Club}
     */
    create({ name, shortName, uniqueNumberPerClass = false, defaultConePenaltyMs = 2000 }) {
      const now = db.clock();
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO clubs (name, short_name, unique_number_per_class, default_cone_penalty_ms,
             created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(name, shortName, uniqueNumberPerClass ? 1 : 0, defaultConePenaltyMs, now, now);
      return /** @type {Club} */ (this.getById(Number(lastInsertRowid)));
    },

    /** @param {number} id @returns {Club | null} */
    getById(id) {
      return toClub(db.prepare(`SELECT ${COLUMNS} FROM clubs WHERE id = ?`).get(id));
    },

    /** @param {string} shortName @returns {Club | null} */
    getByShortName(shortName) {
      return toClub(db.prepare(`SELECT ${COLUMNS} FROM clubs WHERE short_name = ?`).get(shortName));
    },

    /** @returns {Club[]} Sorted by name. */
    list() {
      return db
        .prepare(`SELECT ${COLUMNS} FROM clubs ORDER BY name COLLATE NOCASE, id`)
        .all()
        .map((row) => /** @type {Club} */ (toClub(row)));
    },

    /**
     * Change club settings. Fields left undefined keep their value.
     * `settings` keys are merged into the stored settings; a key set to undefined is kept.
     * @param {number} id
     * @param {{ name?: string, shortName?: string, uniqueNumberPerClass?: boolean, defaultConePenaltyMs?: number, settings?: Record<string, unknown> }} changes
     * @returns {Club | null}
     */
    update(id, { name, shortName, uniqueNumberPerClass, defaultConePenaltyMs, settings }) {
      const current = this.getById(id);
      if (!current) return null;
      /** @type {Record<string, unknown>} */
      const merged = { ...current.settings };
      for (const [key, value] of Object.entries(settings ?? {})) {
        if (value !== undefined) merged[key] = value;
      }
      db.prepare(
        `UPDATE clubs SET
           name = COALESCE(?, name),
           short_name = COALESCE(?, short_name),
           unique_number_per_class = COALESCE(?, unique_number_per_class),
           default_cone_penalty_ms = COALESCE(?, default_cone_penalty_ms),
           settings_json = ?,
           updated_at = ?
         WHERE id = ?`,
      ).run(
        name ?? null,
        shortName ?? null,
        uniqueNumberPerClass === undefined ? null : uniqueNumberPerClass ? 1 : 0,
        defaultConePenaltyMs ?? null,
        JSON.stringify(merged),
        db.clock(),
        id,
      );
      return this.getById(id);
    },

    /**
     * Delete a club and, through the foreign keys, everything in it: users, members, seasons,
     * events, entries and runs. Only the demo club is ever removed this way.
     * @param {number} id
     * @returns {boolean} Whether a club was removed.
     */
    remove(id) {
      return Number(db.prepare('DELETE FROM clubs WHERE id = ?').run(id).changes) > 0;
    },

    /** @returns {number} */
    count() {
      return Number(db.prepare('SELECT COUNT(*) AS n FROM clubs').get()?.n ?? 0);
    },
  };
}

/** @param {Record<string, any> | undefined} row @returns {Club | null} */
function toClub(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    name: row.name,
    shortName: row.short_name,
    uniqueNumberPerClass: Boolean(row.unique_number_per_class),
    defaultConePenaltyMs: Number(row.default_cone_penalty_ms),
    settings: JSON.parse(row.settings_json),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}
