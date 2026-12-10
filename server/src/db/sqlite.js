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
const COPY_PRAGMAS = [
  'PRAGMA journal_mode = DELETE',
  'PRAGMA synchronous = FULL',
  'PRAGMA foreign_keys = OFF',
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
 * @property {<T>(fn: () => Promise<T>) => Promise<T>} withFastWrites Run `fn` with
 *   `synchronous = NORMAL` instead of FULL (see `openDatabase`).
 * @property {(recorder: ChangeRecorder | null) => void} setChangeRecorder Start (or, with null,
 *   stop) recording every write transaction's changes (see `openDatabase`).
 * @property {() => void} close
 */

/**
 * Receives each write transaction's changes, inside that transaction just before COMMIT, so the
 * change and whatever the recorder writes commit or roll back together (phase 12 change log).
 * @typedef {object} ChangeRecorder
 * @property {(changeset: Uint8Array) => void} record Called for every outer transaction, with an
 *   empty changeset when no row changed (the recorder may still have something to note, such as
 *   an AUTOINCREMENT counter, which sessions don't see).
 * @property {() => void} [committed] Called right after that transaction's COMMIT succeeded
 *   (not after a rollback, nor when COMMIT itself failed).
 */

// Statements that change rows. At depth 0 these run in a one-statement transaction of their own
// while a recorder is set, so an autocommit write can't escape the change log. Anything else
// (SELECT, PRAGMA, VACUUM INTO, which SQLite refuses inside a transaction) runs as it is.
const DATA_WRITE = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE)\b/i;
const WRAPPED_CALLS = new Set(['run', 'get', 'all']);

/**
 * Open the database and apply the connection pragmas.
 *
 * `transaction(fn)` starts `BEGIN IMMEDIATE` (take the write lock up front, so two writers never
 * deadlock upgrading from a read lock), commits when `fn` returns and rolls back when it throws.
 * Nested calls use savepoints, so an inner failure undoes only the inner work if the caller
 * catches it. `fn` must be synchronous: `node:sqlite` is synchronous, and awaiting inside a
 * transaction would let other requests' writes interleave with it.
 *
 * `setChangeRecorder(recorder)` turns on the change log (phase 12, P12.1): every outer
 * transaction then records its changes with an SQLite session (rows changed by triggers and
 * foreign key cascades included) and hands the changeset to `recorder.record` before COMMIT.
 * Nested savepoints that roll back leave nothing in it. A data write outside `transaction()`
 * (`INSERT`, `UPDATE`, `DELETE`, `REPLACE` through a prepared statement) is run inside one, so
 * it is recorded too. `exec()` is not wrapped: only migrations use it, before recording starts.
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
 * @param {boolean} [options.copy] A copy of the database kept up to date from the change log
 *   (phase 12): rollback journal instead of WAL, so a USB stick holds one file plus a short-lived
 *   journal, and foreign keys off, because the changesets already hold every row a cascade
 *   changed on the original.
 * @returns {Db}
 */
export function openDatabase(file, { clock = Date.now, readOnly = false, copy = false } = {}) {
  const raw = new DatabaseSync(file, { readOnly });
  try {
    for (const pragma of readOnly ? READ_ONLY_PRAGMAS : copy ? COPY_PRAGMAS : PRAGMAS) {
      raw.exec(pragma);
    }
  } catch (err) {
    // The caller never gets a handle to close, so close it here (for example when the file
    // can't be switched to WAL).
    raw.close();
    throw err;
  }

  /** @type {Map<string, import('node:sqlite').StatementSync>} */
  const statements = new Map();
  let depth = 0;
  /** @type {ChangeRecorder | null} */
  let recorder = null;

  /** @param {string} sql */
  function prepare(sql) {
    let stmt = statements.get(sql);
    if (!stmt) {
      const prepared = raw.prepare(sql);
      stmt = DATA_WRITE.test(sql) ? autocommitInTransaction(prepared) : prepared;
      statements.set(sql, stmt);
    }
    return stmt;
  }

  /**
   * The same statement, but run/get/all at depth 0 go through `transaction()` while a recorder
   * is set, so the change log sees them.
   * @param {import('node:sqlite').StatementSync} stmt
   * @returns {import('node:sqlite').StatementSync}
   */
  function autocommitInTransaction(stmt) {
    return new Proxy(stmt, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== 'function') return value;
        if (!WRAPPED_CALLS.has(/** @type {string} */ (prop))) return value.bind(target);
        return (/** @type {any[]} */ ...args) =>
          recorder && depth === 0
            ? transaction(() => value.apply(target, args))
            : value.apply(target, args);
      },
    });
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
    // One session per outer transaction: it records the net change of everything fn does.
    /** @type {import('node:sqlite').Session | null} */
    let session = null;
    try {
      const logTo = outer ? recorder : null;
      if (logTo) session = raw.createSession();
      const result = fn();
      if (result && typeof (/** @type {any} */ (result).then) === 'function') {
        // Keep a rejection from surfacing later as an unhandled rejection; the TypeError below
        // is the error the caller sees.
        /** @type {Promise<unknown>} */ (/** @type {unknown} */ (result)).catch(() => {});
        throw new TypeError('db.transaction() callbacks must be synchronous');
      }
      if (session && logTo) {
        const changeset = session.changeset();
        // Closed before the recorder writes, so its own row isn't part of the next changeset.
        session.close();
        session = null;
        logTo.record(changeset);
      }
      raw.exec(outer ? 'COMMIT' : `RELEASE ${savepoint}`);
      if (logTo) {
        try {
          logTo.committed?.();
        } catch {
          // The recorder's own problem; the write has already succeeded.
        }
      }
      return result;
    } catch (err) {
      rollback(outer, savepoint);
      throw err;
    } finally {
      try {
        session?.close();
      } catch {
        // Already closed.
      }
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
    setChangeRecorder(next) {
      if (depth > 0) throw new Error('setChangeRecorder() cannot be called inside a transaction');
      recorder = next;
    },
    close() {
      statements.clear();
      if (raw.isOpen) raw.close();
    },
  };
}
