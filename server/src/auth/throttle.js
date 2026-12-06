// SPDX-License-Identifier: GPL-3.0-only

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
 */
export function createLoginThrottle({
  clock = Date.now,
  maxFailures = 5,
  baseLockMs = 30_000,
  maxLockMs = 15 * 60_000,
} = {}) {
  /** @type {Map<string, { failures: number, lockouts: number, lockedUntil: number, lastAt: number }>} */
  const entries = new Map();

  function prune() {
    // Drop keys idle for longer than the longest lock, so the map can't grow without bound.
    const cutoff = clock() - maxLockMs * 2;
    for (const [key, entry] of entries) if (entry.lastAt < cutoff) entries.delete(key);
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

    /** @param {string} key */
    fail(key) {
      if (entries.size > 10_000) prune();
      const now = clock();
      const entry = entries.get(key) ?? { failures: 0, lockouts: 0, lockedUntil: 0, lastAt: now };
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
