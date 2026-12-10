// SPDX-License-Identifier: AGPL-3.0-only

/**
 * @typedef {object} CopyMeta
 * @property {string} sourceInstall The install id of the computer the copy follows.
 * @property {number} schemaVersion
 * @property {number} seq The last change log entry applied.
 * @property {number} term
 * @property {Uint8Array} hash That entry's hash, to check the next one follows it.
 * @property {number} createdAt When the snapshot was made.
 * @property {number} updatedAt When an entry was last applied.
 */

/**
 * The tables a copy of the database keeps for itself (phase 12, P12.2; see db/replicaCopy.js):
 * `replica_meta`, where the copy is in the change log, and `replica_triggers`, the triggers
 * taken out while it is a copy. They exist only in copies, never in the live database, so they
 * are created here rather than by a migration.
 * @param {import('../sqlite.js').Db} db A copy, opened with `{ copy: true }`.
 */
export function replicaCopyRepo(db) {
  return {
    /** @returns {boolean} Whether this database is a copy. */
    isCopy() {
      return Boolean(
        db
          .prepare(
            "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'replica_meta'",
          )
          .get(),
      );
    },

    createTables() {
      db.exec(`CREATE TABLE replica_meta (
        id              INTEGER PRIMARY KEY CHECK (id = 1),
        source_install  TEXT NOT NULL,
        schema_version  INTEGER NOT NULL,
        seq             INTEGER NOT NULL,
        term            INTEGER NOT NULL,
        hash            BLOB NOT NULL,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      )`);
      db.exec(`CREATE TABLE replica_triggers (
        name  TEXT PRIMARY KEY,
        sql   TEXT NOT NULL
      )`);
    },

    /** Saves every trigger's SQL and drops it. */
    disarmTriggers() {
      const triggers = db
        .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
        .all();
      for (const { name, sql } of triggers) {
        db.prepare('INSERT INTO replica_triggers (name, sql) VALUES (?, ?)').run(name, sql);
        db.exec(`DROP TRIGGER "${String(name).replaceAll('"', '""')}"`);
      }
    },

    /** Creates the saved triggers again and removes the copy's own tables. */
    armTriggersAndForget() {
      const triggers = db.prepare('SELECT sql FROM replica_triggers ORDER BY name').all();
      for (const { sql } of triggers) db.exec(String(sql));
      db.exec('DROP TABLE replica_triggers');
      db.exec('DROP TABLE replica_meta');
    },

    /** @returns {number} How many trigger definitions are saved. */
    disarmedCount() {
      const row = db.prepare('SELECT COUNT(*) AS n FROM replica_triggers').get();
      return Number(row?.n ?? 0);
    },

    /** @returns {{ seq: number, term: number, hash: Uint8Array } | null} The snapshot's newest log entry. */
    lastLogEntry() {
      const row = db
        .prepare('SELECT seq, term, hash FROM replica_log ORDER BY seq DESC LIMIT 1')
        .get();
      return row
        ? {
            seq: Number(row.seq),
            term: Number(row.term),
            hash: new Uint8Array(/** @type {Uint8Array} */ (row.hash)),
          }
        : null;
    },

    /** A copy doesn't keep the original's log, only where it ends (in replica_meta). */
    clearLog() {
      db.prepare('DELETE FROM replica_log').run();
    },

    /** @returns {number} */
    schemaVersion() {
      const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get();
      return Number(row?.version ?? 0);
    },

    /** @param {CopyMeta} meta */
    insertMeta(meta) {
      db.prepare(
        `INSERT INTO replica_meta
           (id, source_install, schema_version, seq, term, hash, created_at, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        meta.sourceInstall,
        meta.schemaVersion,
        meta.seq,
        meta.term,
        meta.hash,
        meta.createdAt,
        meta.updatedAt,
      );
    },

    /** @returns {CopyMeta | null} */
    getMeta() {
      const row = db.prepare('SELECT * FROM replica_meta WHERE id = 1').get();
      if (!row) return null;
      return {
        sourceInstall: String(row.source_install),
        schemaVersion: Number(row.schema_version),
        seq: Number(row.seq),
        term: Number(row.term),
        hash: new Uint8Array(/** @type {Uint8Array} */ (row.hash)),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      };
    },

    /** @param {{ seq: number, term: number, hash: Uint8Array, updatedAt: number }} at */
    updatePosition({ seq, term, hash, updatedAt }) {
      db.prepare(
        'UPDATE replica_meta SET seq = ?, term = ?, hash = ?, updated_at = ? WHERE id = 1',
      ).run(seq, term, hash, updatedAt);
    },

    /**
     * Writes the AUTOINCREMENT counters as the original had them (sessions don't carry them).
     * @param {{ name: string, seq: number }[]} counters
     */
    setCounters(counters) {
      db.prepare('DELETE FROM sqlite_sequence').run();
      for (const { name, seq } of counters) {
        db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(name, seq);
      }
    },

    /** @returns {number} Rows pointing at rows that don't exist. */
    foreignKeyProblems() {
      return db.prepare('PRAGMA foreign_key_check').all().length;
    },
  };
}
