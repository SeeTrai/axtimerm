// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { changeLogOf, startChangeLog } from './changeLog.js';
import { replicaLogRepo } from './repos/replicaLog.js';

export const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations', import.meta.url));

const FILE_PATTERN = /^(\d{3})_([a-z0-9_]+)\.sql$/;

/** Thrown when the schema can't be brought up to date; boot stops with its message. */
export class MigrationError extends Error {
  name = 'MigrationError';
}

/**
 * @typedef {object} Migration
 * @property {number} version
 * @property {string} name
 * @property {string} file
 */

/**
 * List the migration files in order. File names are `NNN_name.sql`; numbers must be unique.
 * @param {string} [dir]
 * @returns {Migration[]}
 */
export function listMigrations(dir = MIGRATIONS_DIR) {
  /** @type {Migration[]} */
  const migrations = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.sql')) continue;
    const match = FILE_PATTERN.exec(file);
    if (!match) throw new MigrationError(`Migration file name ${file} must look like 001_name.sql`);
    migrations.push({ version: Number(match[1]), name: match[2], file: path.join(dir, file) });
  }
  migrations.sort((a, b) => a.version - b.version);
  for (let i = 1; i < migrations.length; i++) {
    if (migrations[i].version === migrations[i - 1].version) {
      throw new MigrationError(`Two migrations share number ${migrations[i].version}`);
    }
  }
  return migrations;
}

/**
 * The highest applied migration version, or 0 for an empty database.
 * @param {import('./sqlite.js').Db} db
 * @returns {number}
 */
export function schemaVersion(db) {
  ensureMigrationsTable(db);
  const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get();
  return Number(row?.version ?? 0);
}

/**
 * The newest migration applied, without creating anything: 0 when the database has no
 * migrations table yet. For read-only connections (`axtime doctor`).
 *
 * @param {import('./sqlite.js').Db} db
 * @returns {number}
 */
export function storedSchemaVersion(db) {
  const table = db
    .prepare(
      "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .get();
  if (!table) return 0;
  const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get();
  return Number(row?.version ?? 0);
}

/**
 * Apply every migration not yet recorded in `schema_migrations`, each in its own transaction.
 * A failing migration is rolled back and stops the run. A database that has migrations this code
 * doesn't know (made by a newer build) is refused rather than risk damaging it.
 *
 * @param {import('./sqlite.js').Db} db
 * @param {object} [options]
 * @param {string} [options.dir] Folder with the .sql files.
 * @param {import('../log.js').Logger} [options.log]
 * @returns {{ applied: Migration[], version: number }}
 */
export function migrate(db, { dir = MIGRATIONS_DIR, log } = {}) {
  const migrations = listMigrations(dir);
  const known = migrations.at(-1)?.version ?? 0;
  const current = schemaVersion(db);
  if (current > known) {
    throw new MigrationError(
      `The database is at schema version ${current}, but this version of AXti.me RM only knows ` +
        `up to ${known}. It was probably opened by a newer version; use that version or restore ` +
        'a backup.',
    );
  }

  const done = new Set(
    db
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((row) => Number(row.version)),
  );
  /** @type {Migration[]} */
  const applied = [];
  // What a migration changes is not logged: a copy on another schema version takes a fresh
  // snapshot instead (phase 12). Logging starts again below, also for a database migrated
  // again after a restore.
  if (migrations.some((m) => !done.has(m.version))) changeLogOf(db)?.stop();
  for (const migration of migrations) {
    if (done.has(migration.version)) continue;
    const sql = readFileSync(migration.file, 'utf8');
    try {
      db.transaction(() => {
        db.exec(sql);
        db.prepare(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        ).run(migration.version, migration.name, db.clock());
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new MigrationError(
        `Migration ${path.basename(migration.file)} failed and was rolled back: ${reason}`,
      );
    }
    log?.info(`Applied migration ${path.basename(migration.file)}`);
    applied.push(migration);
  }
  resumeChangeLog(db);
  return { applied, version: schemaVersion(db) };
}

/**
 * Turns the change log on again if the database has one and it isn't running: after migrating,
 * and after a restore that put the previous database back because migrating the new one failed.
 * @param {import('./sqlite.js').Db} db
 */
export function resumeChangeLog(db) {
  if (!changeLogOf(db) && replicaLogRepo(db).exists()) startChangeLog(db);
}

/**
 * The runner owns this table, so it exists before the first migration runs.
 * @param {import('./sqlite.js').Db} db
 */
function ensureMigrationsTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version     INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    applied_at  INTEGER NOT NULL
  )`);
}
