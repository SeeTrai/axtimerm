// SPDX-License-Identifier: AGPL-3.0-only

/**
 * App-wide key/value settings stored as JSON.
 * @param {import('../sqlite.js').Db} db
 */
export function settingsRepo(db) {
  return {
    /**
     * @param {string} key
     * @param {unknown} [fallback] Returned when the key isn't set.
     * @returns {unknown}
     */
    get(key, fallback = undefined) {
      const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key);
      return row ? JSON.parse(String(row.value_json)) : fallback;
    },

    /**
     * @param {string} key
     * @param {unknown} value Anything JSON can represent (not undefined).
     */
    set(key, value) {
      if (value === undefined) throw new TypeError(`settings.set("${key}") needs a value`);
      db.prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json,
                                         updated_at = excluded.updated_at`,
      ).run(key, JSON.stringify(value), db.clock());
    },

    /**
     * @param {string} key
     * @returns {boolean} Whether a value was removed.
     */
    remove(key) {
      return Number(db.prepare('DELETE FROM settings WHERE key = ?').run(key).changes) > 0;
    },
  };
}
