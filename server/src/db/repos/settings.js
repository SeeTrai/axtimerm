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

/**
 * Settings that belong to one computer, not to the data (phase 12, P12.1): a copy of the
 * database on another computer (a USB restore, a standby) must not take over this computer's
 * serial port name, since `COM3` on a laptop is `/dev/ttyUSB0` on a Pi. Stored as `<key>@<install
 * id>`. Versions before phase 12 saved the shared `<key>`: the computer that upgrades takes it
 * over as its own at startup (`adoptShared`), so its timer settings stay and a copy made from
 * then on carries no shared value for another computer to inherit.
 */
export const MACHINE_SETTING_KEYS = Object.freeze(['hardware', 'usbBackup']);

/**
 * The settings repo, with the keys in MACHINE_SETTING_KEYS kept per computer.
 * @param {import('../sqlite.js').Db} db
 * @param {string} installId This computer's install id (`install.id` in the data folder).
 */
export function machineSettingsRepo(db, installId) {
  const shared = settingsRepo(db);
  /** @param {string} key */
  const own = (key) => (MACHINE_SETTING_KEYS.includes(key) ? `${key}@${installId}` : key);
  return {
    /**
     * @param {string} key
     * @param {unknown} [fallback]
     * @returns {unknown}
     */
    get(key, fallback = undefined) {
      const mine = shared.get(own(key));
      return mine === undefined ? shared.get(key, fallback) : mine;
    },
    /** @param {string} key @param {unknown} value */
    set(key, value) {
      shared.set(own(key), value);
    },
    /** @param {string} key @returns {boolean} */
    remove(key) {
      return shared.remove(own(key));
    },
    /**
     * Makes the shared values of per-computer settings (saved before phase 12) this computer's
     * own, and removes the shared ones. Run once at startup; does nothing after that.
     * @returns {string[]} The keys taken over.
     */
    adoptShared() {
      /** @type {string[]} */
      const adopted = [];
      db.transaction(() => {
        for (const key of MACHINE_SETTING_KEYS) {
          const value = shared.get(key);
          if (value === undefined) continue;
          if (shared.get(own(key)) === undefined) shared.set(own(key), value);
          shared.remove(key);
          adopted.push(key);
        }
      });
      return adopted;
    },
  };
}
