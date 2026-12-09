// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync } from 'node:sqlite';

export const DB_FILE_NAME = 'axtime.db';

// conventions §4. WAL lets the many result screens read while timing writes. synchronous = FULL
// flushes every commit to disk before it returns, so a finish the Time Keeper saw is still there
// after a power cut (with NORMAL a cut could lose the last few commits, though never corrupt the
// file). It costs one flush per write, which the timing bench includes. busy_timeout covers the
// rare moment a second connection (backup, CLI) holds the write lock.
const PRAGMAS = [
  'PRAGMA journal_mode = WAL',
  'PRAGMA synchronous = FULL',
  'PRAGMA foreign_keys = ON',
  'PRAGMA busy_timeout = 5000',
];
const READ_ONLY_PRAGMAS = ['PRAGMA foreign_keys = ON', 'PRAGMA busy_timeout = 5000'];

/**
 * @typedef {object} Db
 * @property {DatabaseSync} raw The underlying connection; only db/ code should touch it.
 * @property {string} path File path, or ':memory:'.
 * @property {() => number} clock Epoch ms; repos use it for `*_at` columns so tests can fix time.
 * @property {(sql: string) => import('node:sqlite').StatementSync} prepare Cached prepared statement.
 * @property {(sql: string) => void} exec Run one or more statements with no parameters.
 * @property {<T>(fn: () => T) => T} transaction Run `fn` in a transaction (see `openDatabase`).
 * @property {<T>(fn: () => Promise<T>) => Promise<T>} withFastWrites Run `fn` with
 *   `synchronous = NORMAL` instead of FULL (see `openDatabase`).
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
 * `withFastWrites(fn)` is for bulk work that makes thousands of small commits, such as adding
 * the demo club: one flush per commit costs about a millisecond on Linux but far more on
 * Windows (the demo took minutes there). While `fn` runs, commits skip that flush; a power cut
 * could lose the last few, never corrupt the file (WAL). FULL comes back when the last caller
 * finishes, whether `fn` resolved or threw.
 *
 * @param {string} file Database file path, or ':memory:'.
 * @param {object} [options]
 * @param {() => number} [options.clock]
 * @param {boolean} [options.readOnly] Opens without write access and leaves the journal mode
 *   alone (`axtime doctor` must not change the file).
 * @returns {Db}
 */
export function openDatabase(file, { clock = Date.now, readOnly = false } = {}) {
  const raw = new DatabaseSync(file, { readOnly });
  try {
    for (const pragma of readOnly ? READ_ONLY_PRAGMAS : PRAGMAS) raw.exec(pragma);
  } catch (err) {
    // The caller never gets a handle to close, so close it here (for example when the file
    // can't be switched to WAL).
    raw.close();
    throw err;
  }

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
    // Refuse async callbacks before they start: once they await, their later writes would run
    // after this transaction has ended (AGENTS.md gotchas).
    if (fn.constructor.name === 'AsyncFunction') {
      throw new TypeError('db.transaction() callbacks must be synchronous');
    }
    const outer = depth === 0;
    const savepoint = `sp_${depth}`;
    raw.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`);
    depth++;
    try {
      const result = fn();
      if (result && typeof (/** @type {any} */ (result).then) === 'function') {
        // Keep a rejection from surfacing later as an unhandled rejection; the TypeError below
        // is the error the caller sees.
        /** @type {Promise<unknown>} */ (/** @type {unknown} */ (result)).catch(() => {});
        throw new TypeError('db.transaction() callbacks must be synchronous');
      }
      raw.exec(outer ? 'COMMIT' : `RELEASE ${savepoint}`);
      return result;
    } catch (err) {
      rollback(outer, savepoint);
      throw err;
    } finally {
      // Exactly once, whether fn, COMMIT or RELEASE failed.
      depth--;
    }
  }

  /**
   * Undo after a failure in `fn` or in COMMIT/RELEASE. A failed rollback must not hide the
   * original error, so its own errors are ignored.
   * @param {boolean} outer
   * @param {string} savepoint
   */
  function rollback(outer, savepoint) {
    try {
      if (outer) {
        if (raw.isTransaction) raw.exec('ROLLBACK');
      } else {
        raw.exec(`ROLLBACK TO ${savepoint}`);
        raw.exec(`RELEASE ${savepoint}`);
      }
    } catch {
      // Nothing left to undo.
    }
  }

  let fastWriters = 0;
  /**
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  async function withFastWrites(fn) {
    // Count the caller only once NORMAL is set: if the PRAGMA throws (inside a transaction,
    // say), a stale count would keep every later call on FULL.
    if (fastWriters === 0) raw.exec('PRAGMA synchronous = NORMAL');
    fastWriters++;
    try {
      return await fn();
    } finally {
      if (--fastWriters === 0) raw.exec('PRAGMA synchronous = FULL');
    }
  }

  return {
    raw,
    path: file,
    clock,
    prepare,
    exec: (sql) => raw.exec(sql),
    transaction,
    withFastWrites,
    close() {
      statements.clear();
      if (raw.isOpen) raw.close();
    },
  };
}
