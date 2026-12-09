// SPDX-License-Identifier: AGPL-3.0-only

// Text for the Import from RM 2 page (phase-09 P9.4). The report file explains each reason in
// full; the page shows a short label.

/** Why a result differs from RM 2's, in a few words. */
export const REASON_LABELS = Object.freeze({
  pax_rounding: 'PAX time 1 ms apart (RM 2 cut fractions off)',
  sub_ms: 'Raw time had fractions of a millisecond',
  cone_penalty: 'Cone penalty setting differs from how RM 2 scored it',
  run_limit: 'RM 2 ignored the limit on runs',
  no_time: 'Driver has no counted run left',
  stale: "RM 2 didn't rescore after a run changed",
  others: "Follows another driver's changed result",
  unexplained: 'No known cause',
});

/** @param {string} code */
export const reasonLabel = (code) =>
  REASON_LABELS[/** @type {keyof typeof REASON_LABELS} */ (code)] ?? code;

/**
 * How many of a kind of record an import wrote.
 * @param {Record<string, { created: number, updated: number }>} counts
 * @param {string} kind
 */
export function countOf(counts, kind) {
  const c = counts[kind];
  return c ? c.created + c.updated : 0;
}

/** @param {number} n @param {string} word One of them, e.g. 'season'. */
export const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

/** @param {number} ms */
export const seconds = (ms) => `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)} s`;

/**
 * The target picker's choices: a new club, one of this install's, or none.
 * @param {{ id: number, name: string }[]} clubs
 * @returns {{ value: string, label: string }[]}
 */
export function targetOptions(clubs) {
  return [
    { value: 'new', label: 'A new club' },
    ...clubs.map((c) => ({ value: String(c.id), label: `Into ${c.name}` })),
    { value: 'skip', label: "Don't import this club" },
  ];
}
