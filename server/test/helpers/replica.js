// SPDX-License-Identifier: AGPL-3.0-only
import { copyFileSync } from 'node:fs';
import { openDatabase } from '../../src/db/sqlite.js';

let copies = 0;

/**
 * Opens a snapshot file as a copy and applies change log entries to it, the way phase 12's copies
 * will (P12.2): triggers dropped and foreign keys off first, because the changesets already hold what the primary's
 * triggers did, and the AUTOINCREMENT counters written back from each entry.
 *
 * @param {string} file A snapshot made with `snapshotDatabase` before the entries were written. It
 *   is left as it is: the copy is a new file beside it.
 * @param {import('../../src/db/repos/replicaLog.js').ReplicaLogEntry[]} entries
 * @returns {import('../../src/db/sqlite.js').Db} The copy, open; the caller closes it.
 */
export function replayInto(file, entries) {
  const target = `${file}.copy${++copies}`;
  copyFileSync(file, target);
  const copy = openDatabase(target);
  const triggers = copy
    .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'")
    .all()
    .map((row) => String(row.name));
  for (const name of triggers) copy.exec(`DROP TRIGGER "${name}"`);
  // Foreign key cascades too: the changeset already holds every row a cascade removed on the
  // primary, and a cascade on the copy would remove them first, so applying those removals
  // would find nothing.
  copy.exec('PRAGMA foreign_keys = OFF');
  for (const entry of entries) {
    const ok = copy.raw.applyChangeset(entry.changeset, {
      onConflict: (/** @type {number} */ kind) => {
        throw new Error(`Change log entry ${entry.seq} conflicts with the copy (kind ${kind})`);
      },
    });
    if (!ok) throw new Error(`Change log entry ${entry.seq} was not applied`);
    for (const { name, seq } of entry.counters) {
      copy.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(name);
      copy.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(name, seq);
    }
  }
  return copy;
}

/**
 * Every row of every table but the change log and a copy's own tables, in a stable
 * order, for comparing a copy with the original. Row ids aren't compared: tables keyed by
 * something other than an INTEGER PRIMARY KEY may number their rows differently on a copy.
 * @param {import('../../src/db/sqlite.js').Db} db
 * @returns {Record<string, unknown[]>}
 */
export function dumpTables(db) {
  const tables = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT IN ('replica_log', 'replica_meta', 'replica_triggers')
       ORDER BY name`,
    )
    .all()
    .map((row) => String(row.name));
  /** @type {Record<string, unknown[]>} */
  const out = {};
  for (const table of tables) {
    const columns = db
      .prepare(`PRAGMA table_info("${table}")`)
      .all()
      .map((_row, i) => i + 1);
    out[table] = db
      .prepare(`SELECT * FROM "${table}" ORDER BY ${columns.join(', ')}`)
      .all()
      .map((row) => ({ ...row }));
  }
  return out;
}
