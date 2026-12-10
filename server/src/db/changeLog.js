// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { replicaLogRepo } from './repos/replicaLog.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** How long the log is kept (phase-12 "Size and pruning"). */
export const LOG_LIMITS = Object.freeze({
  /** Entries younger than this stay even when every copy has them. */
  minAgeMs: DAY_MS,
  /** Entries older than this go, even when a copy still needs them (it snapshots instead). */
  maxAgeMs: 7 * DAY_MS,
  /** The log is cut back to this many changeset bytes, newest kept. */
  maxBytes: 256 * 1024 * 1024,
});

const EMPTY_HASH = new Uint8Array(32);

/**
 * The hash that chains an entry to the one before it.
 * @param {Uint8Array} previous
 * @param {Uint8Array} changeset
 * @param {string} counters The JSON stored with the entry.
 * @returns {Uint8Array}
 */
export function chainHash(previous, changeset, counters) {
  return new Uint8Array(
    createHash('sha256').update(previous).update(changeset).update(counters).digest(),
  );
}

/**
 * @typedef {object} ChangeLog
 * @property {() => { seq: number, term: number } | null} last The newest entry.
 * @property {(options?: { keepFromSeq?: number, now?: number, limits?: Partial<typeof LOG_LIMITS> }) => number} prune
 *   Removes old entries; `keepFromSeq` is the lowest seq a copy still needs. Returns how many went.
 * @property {(listener: (seq: number) => void) => () => void} onAppend Called after each commit
 *   that added an entry (P12.3's USB writer listens); returns a function that stops listening.
 * @property {() => void} stop
 */

/** @type {WeakMap<import('./sqlite.js').Db, ChangeLog>} */
const logs = new WeakMap();

/**
 * The change log running on this connection, or null before migration 013.
 * @param {import('./sqlite.js').Db} db
 * @returns {ChangeLog | null}
 */
export function changeLogOf(db) {
  return logs.get(db) ?? null;
}

/**
 * Turns on the change log for this connection (phase 12, P12.1): every write transaction from
 * now on adds one `replica_log` row with its changeset, in the same transaction. Called by
 * `migrate()` once the table exists, so every caller that opens and migrates the database gets
 * it, and nothing a migration does is logged (a copy on another schema version takes a fresh
 * snapshot instead).
 *
 * @param {import('./sqlite.js').Db} db
 * @param {object} [options]
 * @param {number} [options.term] The takeover term (P12.8); 0 until then.
 * @returns {ChangeLog}
 */
export function startChangeLog(db, { term = 0 } = {}) {
  const repo = replicaLogRepo(db);
  /** @type {Set<(seq: number) => void>} */
  const listeners = new Set();
  /** @returns {string} The counters of the newest entry, as stored. */
  function lastCounters() {
    return repo.lastCounters() ?? '[]';
  }

  /** The entry this transaction appended, announced once its COMMIT has succeeded. */
  let pending = 0;

  /** @type {import('./sqlite.js').ChangeRecorder} */
  const recorder = {
    record(changeset) {
      pending = 0;
      // Read inside the transaction, so it is always the last committed entry: several writes
      // in one tick each chain to the one before, and a COMMIT that failed left nothing behind.
      const previous = repo.last();
      const counters = repo.counters();
      const countersJson = JSON.stringify(counters);
      // Nothing changed, not even a counter (syncRepo.nextChangeId moves only sqlite_sequence,
      // which sessions don't record): nothing to log.
      if (changeset.length === 0 && countersJson === lastCounters()) return;
      const hash = chainHash(previous ? previous.hash : EMPTY_HASH, changeset, countersJson);
      pending = repo.append({ term, at: db.clock(), hash, changeset, counters });
    },
    committed() {
      const seq = pending;
      pending = 0;
      if (seq === 0 || listeners.size === 0) return;
      // After the caller's code, so a listener never runs inside someone's request handling.
      queueMicrotask(() => {
        for (const listener of listeners) {
          try {
            listener(seq);
          } catch {
            // A listener's own problem; the write has already succeeded.
          }
        }
      });
    },
  };
  // A second start replaces the first; stopping it after installing this recorder would turn
  // recording off.
  logs.get(db)?.stop();
  db.setChangeRecorder(recorder);

  /** @type {ChangeLog} */
  const log = {
    last() {
      const row = repo.last();
      return row ? { seq: row.seq, term: row.term } : null;
    },

    prune({ keepFromSeq = Number.POSITIVE_INFINITY, now = db.clock(), limits = {} } = {}) {
      const { minAgeMs, maxAgeMs, maxBytes } = { ...LOG_LIMITS, ...limits };
      // Entries a copy no longer needs, once they are a day old.
      const youngFrom = repo.firstSeqSince(now - minAgeMs) || Number.POSITIVE_INFINITY;
      let cut = Math.min(keepFromSeq, youngFrom);
      // Past the hard limits they go anyway, so an unplugged stick or a spare left off can't
      // fill the disk; that copy takes a fresh snapshot when it comes back.
      const recentFrom = repo.firstSeqSince(now - maxAgeMs) || Number.POSITIVE_INFINITY;
      cut = Math.max(cut, recentFrom);
      cut = Math.max(cut, repo.seqKeepingBytes(maxBytes));
      // Never remove the newest entry: the next one chains to its hash, and a copy compares it.
      const newestSeq = repo.last()?.seq ?? 0;
      cut = Math.min(cut, newestSeq);
      if (!Number.isFinite(cut) || cut <= repo.firstSeq()) return 0;
      // Removing log rows is not itself a change to log.
      db.setChangeRecorder(null);
      try {
        return repo.removeBefore(cut);
      } finally {
        db.setChangeRecorder(recorder);
      }
    },

    onAppend(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    stop() {
      db.setChangeRecorder(null);
      listeners.clear();
      if (logs.get(db) === log) logs.delete(db);
    },
  };
  logs.set(db, log);
  return log;
}
