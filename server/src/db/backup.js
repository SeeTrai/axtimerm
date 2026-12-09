// SPDX-License-Identifier: AGPL-3.0-only

// Copying the database in and out for backups (phase-08 P8.5). Lives in db/ because it talks to
// SQLite directly; services/backup.js does the rest.

import { backup, DatabaseSync } from 'node:sqlite';

/**
 * Writes a consistent copy of the open database to `file` (which must not exist). `VACUUM INTO`
 * reads one snapshot, so writes going on at the same time are either all in the copy or not at
 * all, and the copy is compact and in rollback-journal mode, ready to zip.
 * @param {import('./sqlite.js').Db} db
 * @param {string} file
 */
export function snapshotDatabase(db, file) {
  db.prepare('VACUUM INTO ?').run(file);
}

/**
 * Opens a database file read-only and says what it is, without changing it.
 * @param {string} file
 * @returns {{ ok: true, schemaVersion: number } | { ok: false, problem: string }}
 */
export function inspectDatabase(file) {
  /** @type {DatabaseSync | undefined} */
  let raw;
  try {
    raw = new DatabaseSync(file, { readOnly: true });
    const check = raw.prepare('PRAGMA quick_check').get();
    if (check?.quick_check !== 'ok') {
      return { ok: false, problem: `the database is damaged (${String(check?.quick_check)})` };
    }
    const table = raw
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
      .get();
    if (!table) return { ok: false, problem: 'it is not an AXti.me database' };
    const row = raw.prepare('SELECT MAX(version) AS version FROM schema_migrations').get();
    return { ok: true, schemaVersion: Number(row?.version ?? 0) };
  } catch (err) {
    return { ok: false, problem: err instanceof Error ? err.message : String(err) };
  } finally {
    raw?.close();
  }
}

/**
 * Replaces the contents of the open database with the database in `file`, in place, so every
 * part of the server keeps its connection (SQLite's online backup, copying into our own file).
 * Prepared statements re-prepare themselves on the new schema. All pages go in one step, so
 * nothing can write in between.
 * @param {import('./sqlite.js').Db} db
 * @param {string} file
 */
export async function replaceDatabase(db, file) {
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    await backup(source, db.path, { rate: 2 ** 30 });
  } finally {
    source.close();
  }
}
