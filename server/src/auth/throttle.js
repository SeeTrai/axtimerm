// SPDX-License-Identifier: AGPL-3.0-only

/**
 * In-memory login throttle per key (IP + username). After `maxFailures` failures the key is
 * locked for `baseLockMs`, doubling on each further lockout up to `maxLockMs`. A success resets
 * it. Memory only on purpose: a restart clearing it is fine for a LAN app.
 *
 * @param {object} [options]
 * @param {() => number} [options.clock]
 * @param {number} [options.maxFailures]
 * @param {number} [options.baseLockMs]
 * @param {number} [options.maxLockMs]
 * @param {number} [options.maxEntries] Keys kept at most.
 */
export function createLoginThrottle({
  clock = Date.now,
  maxFailures = 5,
  baseLockMs = 30_000,
  maxLockMs = 15 * 60_000,
  maxEntries = 10_000,
} = {}) {
  /**
   * Keyed by IP + username, oldest activity first: every update deletes and re-inserts its key,
   * so Map order is least recently used first.
   * @type {Map<string, { failures: number, lockouts: number, lockedUntil: number, lastAt: number }>}
   */
  const entries = new Map();
  /** Logins being checked right now, per key: they count against the remaining attempts. */
  /** @type {Map<string, number>} */
  const inFlight = new Map();
  let lastPrune = -Infinity;

  function prune() {
    const now = clock();
    // Keys idle for longer than the longest lock no longer matter. Oldest come first, so stop at
    // the first recent one; at most once a minute, so a burst can't make every failure a scan.
    if (now - lastPrune >= 60_000) {
      lastPrune = now;
      const cutoff = now - maxLockMs * 2;
      for (const [key, entry] of entries) {
        if (entry.lastAt >= cutoff) break;
        entries.delete(key);
      }
    }
    // Hard cap: a flood of distinct usernames evicts the least recently used keys.
    while (entries.size >= maxEntries) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  }

  return {
    /**
     * @param {string} key
     * @returns {{ allowed: boolean, retryAfterMs: number }} `retryAfterMs` is 0 when allowed.
     */
    check(key) {
      const entry = entries.get(key);
      const now = clock();
      if (entry && entry.lockedUntil > now) {
        return { allowed: false, retryAfterMs: entry.lockedUntil - now };
      }
      return { allowed: true, retryAfterMs: 0 };
    },

    /**
     * Like `check`, but also holds one of the remaining attempts until `release`. Password checks
     * take a moment, so without this a burst of parallel guesses would all start before the
     * first failure is counted.
     * @param {string} key
     * @returns {{ allowed: true } | { allowed: false, retryAfterMs: number }}
     */
    reserve(key) {
      const gate = this.check(key);
      if (!gate.allowed) return gate;
      const pending = inFlight.get(key) ?? 0;
      const failures = entries.get(key)?.failures ?? 0;
      if (failures + pending >= maxFailures) return { allowed: false, retryAfterMs: 1000 };
      inFlight.set(key, pending + 1);
      return { allowed: true };
    },

    /** Give back an attempt held by `reserve` (call in `finally`). @param {string} key */
    release(key) {
      const pending = (inFlight.get(key) ?? 0) - 1;
      if (pending > 0) inFlight.set(key, pending);
      else inFlight.delete(key);
    },

    /** @param {string} key */
    fail(key) {
      const now = clock();
      const entry = entries.get(key) ?? { failures: 0, lockouts: 0, lockedUntil: 0, lastAt: now };
      entries.delete(key);
      prune();
      entry.failures++;
      entry.lastAt = now;
      if (entry.failures >= maxFailures) {
        entry.lockedUntil = now + Math.min(baseLockMs * 2 ** entry.lockouts, maxLockMs);
        entry.lockouts++;
        entry.failures = 0;
      }
      entries.set(key, entry);
    },

    /** @param {string} key */
    succeed(key) {
      entries.delete(key);
    },
  };
}
