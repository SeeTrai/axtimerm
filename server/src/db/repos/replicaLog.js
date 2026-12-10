// SPDX-License-Identifier: AGPL-3.0-only

/** What one entry takes, roughly: its changeset, counters, hash and the fixed columns. */
const ENTRY_BYTES =
  'LENGTH(changeset) + COALESCE(LENGTH(counters), 0) + COALESCE(LENGTH(hash), 0) + 24';

/**
 * @typedef {object} ReplicaLogEntry
 * @property {number} seq
 * @property {number} term
 * @property {number} at
 * @property {Uint8Array} hash
 * @property {Uint8Array} changeset
 * @property {{ name: string, seq: number }[]} counters
 */

/**
 * @param {Record<string, any>} row
 * @returns {ReplicaLogEntry}
 */
function toEntry(row) {
  return {
    seq: Number(row.seq),
    term: Number(row.term),
    at: Number(row.at),
    hash: /** @type {Uint8Array} */ (row.hash),
    changeset: /** @type {Uint8Array} */ (row.changeset),
    counters: JSON.parse(String(row.counters)),
  };
}

/**
 * The change log (phase 12, P12.1; migration 013). Rows are written by `db/changeLog.js` inside
 * each write transaction; copies read them in order.
 * @param {import('../sqlite.js').Db} db
 */
export function replicaLogRepo(db) {
  return {
    /** Whether the table exists (it doesn't before migration 013). */
    exists() {
      return Boolean(
        db
          .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get('replica_log'),
      );
    },

    /**
     * The AUTOINCREMENT counters as they stand now. Sessions don't record sqlite_sequence, so
     * each entry carries them for copies to write back.
     * @returns {{ name: string, seq: number }[]}
     */
    counters() {
      return db
        .prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name')
        .all()
        .map((row) => ({ name: String(row.name), seq: Number(row.seq) }));
    },

    /**
     * @param {{ term: number, at: number, hash: Uint8Array, changeset: Uint8Array,
     *   counters: { name: string, seq: number }[] }} entry
     * @returns {number} The new entry's seq.
     */
    append({ term, at, hash, changeset, counters }) {
      const result = db
        .prepare(
          `INSERT INTO replica_log (term, at, hash, changeset, counters)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(term, at, hash, changeset, JSON.stringify(counters));
      return Number(result.lastInsertRowid);
    },

    /** @returns {{ seq: number, term: number, hash: Uint8Array } | null} The newest entry. */
    last() {
      const row = db
        .prepare('SELECT seq, term, hash FROM replica_log ORDER BY seq DESC LIMIT 1')
        .get();
      return row
        ? {
            seq: Number(row.seq),
            term: Number(row.term),
            hash: /** @type {Uint8Array} */ (row.hash),
          }
        : null;
    },

    /** @returns {number | null} When the newest entry was written (epoch ms). */
    lastAt() {
      const row = db.prepare('SELECT at FROM replica_log ORDER BY seq DESC LIMIT 1').get();
      return row ? Number(row.at) : null;
    },

    /** @returns {string | null} The newest entry's counters JSON, as stored. */
    lastCounters() {
      const row = db.prepare('SELECT counters FROM replica_log ORDER BY seq DESC LIMIT 1').get();
      return row ? String(row.counters) : null;
    },

    /** @returns {number} The oldest seq still kept, or 0 when the log is empty. */
    firstSeq() {
      const row = db.prepare('SELECT MIN(seq) AS seq FROM replica_log').get();
      return Number(row?.seq ?? 0);
    },

    /**
     * Entries after `seq`, oldest first.
     * @param {number} seq
     * @param {number} [limit]
     * @returns {ReplicaLogEntry[]}
     */
    after(seq, limit = 500) {
      return db
        .prepare(
          `SELECT seq, term, at, hash, changeset, counters FROM replica_log
           WHERE seq > ? ORDER BY seq LIMIT ?`,
        )
        .all(seq, limit)
        .map(toEntry);
    },

    /** @returns {{ entries: number, bytes: number }} */
    size() {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS entries, COALESCE(SUM(${ENTRY_BYTES}), 0) AS bytes FROM replica_log`,
        )
        .get();
      return { entries: Number(row?.entries ?? 0), bytes: Number(row?.bytes ?? 0) };
    },

    /**
     * Removes entries with seq below `seq`.
     * @param {number} seq
     * @returns {number} How many went.
     */
    removeBefore(seq) {
      return Number(db.prepare('DELETE FROM replica_log WHERE seq < ?').run(seq).changes);
    },

    /**
     * The lowest seq to keep so that the entries kept since then hold at most `maxBytes`
     * (the newest entries are kept first).
     * @param {number} maxBytes
     * @returns {number} 0 when everything fits.
     */
    seqKeepingBytes(maxBytes) {
      // Every stored field counts, so counter-only entries (empty changeset) aren't free.
      const row = db
        .prepare(
          `SELECT seq FROM (
             SELECT seq, SUM(${ENTRY_BYTES}) OVER (ORDER BY seq DESC) AS total
             FROM replica_log
           ) WHERE total > ? ORDER BY seq DESC LIMIT 1`,
        )
        .get(maxBytes);
      return row ? Number(row.seq) + 1 : 0;
    },

    /**
     * The lowest seq written at or after `at`.
     * @param {number} at
     * @returns {number} 0 when there is none (every entry is older).
     */
    firstSeqSince(at) {
      const row = db.prepare('SELECT MIN(seq) AS seq FROM replica_log WHERE at >= ?').get(at);
      return Number(row?.seq ?? 0);
    },
  };
}
