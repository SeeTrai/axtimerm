// SPDX-License-Identifier: GPL-3.0-only
import { DatabaseSync } from 'node:sqlite';

export const DB_FILE_NAME = 'axtime.db';

// conventions §4. WAL lets the many result screens read while timing writes; NORMAL is safe with
// WAL (a power cut can lose the last commit, never corrupt the file); busy_timeout covers the
// rare moment a second connection (backup, CLI) holds the write lock.
const PRAGMAS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA synchronous = NORMAL',
  'PRAGMA foreign_keys = ON',
  'PRAGMA busy_timeout = 5000',
];

/**
 * @typedef {object} Db
 * @property {DatabaseSync} raw The underlying connection; only db/ code should touch it.
 * @property {string} path File path, or ':memory:'.
 * @property {() => number} clock Epoch ms; repos use it for `*_at` columns so tests can fix time.
 * @property {(sql: string) => import('node:sqlite').StatementSync} prepare Cached prepared statement.
 * @property {(sql: string) => void} exec Run one or more statements with no parameters.
 * @property {<T>(fn: () => T) => T} transaction Run `fn` in a transaction (see `openDatabase`).
 * @property {() => void} close
 */

/**
 * Open the database and apply the connection pragmas.
 *
 * `transaction(fn)` starts `BEGIN IMMEDIATE` (take the write lock up front, so two writers never
 * deadlock upgrading from a read lock), commits when `fn` returns and rolls back when it throws.
 * Nested calls use savepoints, so an inner failure undoes only the inner work if the caller
 * catches it. `fn` must be synchronous: `node:sqlite` is synchronous, and awaiting inside a
 * transaction would let other requests' writes interleave with it.
 *
 * @param {string} file Database file path, or ':memory:'.
 * @param {object} [options]
 * @param {() => number} [options.clock]
 * @returns {Db}
 */
export function openDatabase(file, { clock = Date.now } = {}) {
  const raw = new DatabaseSync(file);
  for (const pragma of PRAGMAS) raw.exec(pragma);

  /** @type {Map<string, import('node:sqlite').StatementSync>} */
  const statements = new Map();
  let depth = 0;

  /** @param {string} sql */
  function prepare(sql) {
    let stmt = statements.get(sql);
    if (!stmt) {
      stmt = raw.prepare(sql);
      statements.set(sql, stmt);
    }
    return stmt;
  }

  /**
   * @template T
   * @param {() => T} fn
   * @returns {T}
   */
  function transaction(fn) {
    const savepoint = `sp_${depth}`;
    raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`);
    depth++;
    try {
      const result = fn();
      if (result && typeof (/** @type {any} */ (result).then) === 'function') {
        throw new TypeError('db.transaction() callbacks must be synchronous');
      }
      depth--;
      raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${savepoint}`);
      return result;
    } catch (err) {
      depth--;
      if (depth === 0) {
        raw.exec('ROLLBACK');
      } else {
        raw.exec(`ROLLBACK TO ${savepoint}`);
        raw.exec(`RELEASE ${savepoint}`);
      }
      throw err;
    }
  }

  return {
    raw,
    path: file,
    clock,
    prepare,
    exec: (sql) => raw.exec(sql),
    transaction,
    close() {
      statements.clear();
      if (raw.isOpen) raw.close();
    },
  };
}
