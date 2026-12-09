// SPDX-License-Identifier: AGPL-3.0-only

// Pure domain logic (scoring, queue, points) lives under this folder. It does no I/O, never reads
// the clock and never mutates its inputs. See conventions.md §2 and AGENTS.md §2.

/**
 * Placeholder so the strict type check has a file to check until Phase 4A adds real code.
 * @param {number} ms Integer milliseconds.
 * @returns {boolean} Whether the value is a whole, non-negative number of milliseconds.
 */
export function isWholeMs(ms) {
  return Number.isInteger(ms) && ms >= 0;
}
