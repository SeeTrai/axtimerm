// SPDX-License-Identifier: AGPL-3.0-only

// Pure helpers for the Raw times page (P4B.8, reworked for timing volunteers in UI redesign step
// 20): each time the timer, the manual timer or the Time Keeper sent, with the car and driver of
// the run it went to, filtered by what it was and sorted by any column.

import { TIMER_KINDS, TIMER_SOURCES } from './runPages.js';
import { formatMs } from './timeKeeper.js';

/** @typedef {import('./api/timing.js').TimerEvent} TimerEvent */
/** @typedef {import('./runPages.js').Entry} Entry */
/** @typedef {'all' | 'finish' | 'unused' | 'start' | 'fix' | 'split'} RawShow */
/** @typedef {'at' | 'car' | 'time' | 'run'} RawSortKey */
/** @typedef {{ key: RawSortKey, dir: 'asc' | 'desc' }} RawSort */

/**
 * @typedef {object} RawRow
 * @property {number} id
 * @property {number} at
 * @property {TimerEvent['kind']} kind
 * @property {string} kindLabel
 * @property {'finish' | 'start' | 'fix' | 'split'} group
 * @property {string} source
 * @property {string} sourceLabel
 * @property {number | null} rawMs
 * @property {string} timeText the time as shown, '' when there is none
 * @property {number | null} runId
 * @property {number | null} runNumber null when the run isn't known here (still queued, deleted)
 * @property {Entry | null} entry the run's driver, when known
 * @property {boolean} unused a finish that went to no run (nothing was queued, or the run was
 *   deleted since)
 */

/** Course fixes: what the Time Keeper or the timer's buttons did to the cars on course. */
const FIXES = new Set(['reset_start', 'reset_finish', 'remove_start', 'clear']);

/** @param {TimerEvent['kind']} kind @returns {RawRow['group']} */
const groupOf = (kind) =>
  kind === 'finish' ? 'finish' : kind === 'start' ? 'start' : FIXES.has(kind) ? 'fix' : 'split';

/**
 * One row per timer event, with the run's number and driver when this page knows the run.
 * @param {readonly TimerEvent[]} items
 * @param {ReadonlyMap<number, { runNumber: number, participantId: number }>} runs by run id
 * @param {ReadonlyMap<number, Entry>} entries by participant id
 * @returns {RawRow[]}
 */
export function rawRows(items, runs, entries) {
  return items.map((t) => {
    const run = t.runId === null ? undefined : runs.get(t.runId);
    return {
      id: t.id,
      at: t.at,
      kind: t.kind,
      kindLabel: TIMER_KINDS[t.kind] ?? t.kind,
      group: groupOf(t.kind),
      source: t.source,
      sourceLabel: TIMER_SOURCES[t.source] ?? t.source,
      rawMs: t.rawMs,
      timeText: t.rawMs === null ? '' : formatMs(t.rawMs),
      runId: t.runId,
      runNumber: run?.runNumber ?? null,
      entry: run ? (entries.get(run.participantId) ?? null) : null,
      unused: t.kind === 'finish' && t.runId === null,
    };
  });
}

/**
 * How many rows each "Show" choice would list.
 * @param {readonly RawRow[]} rows
 * @returns {Record<RawShow, number>}
 */
export function showCounts(rows) {
  /** @type {Record<RawShow, number>} */
  const counts = { all: rows.length, finish: 0, unused: 0, start: 0, fix: 0, split: 0 };
  for (const r of rows) {
    counts[r.group]++;
    if (r.unused) counts.unused++;
  }
  return counts;
}

/**
 * The "Show" chips: all, finishes and starts always; finishes with no run, course fixes and splits
 * only when there are some, so the row stays short on a phone.
 * @param {Record<RawShow, number>} counts
 * @param {RawShow} current kept even at 0, so the chip that is on never disappears
 */
export function showOptions(counts, current) {
  /** @type {{ value: RawShow, label: string }[]} */
  const all = [
    { value: 'all', label: 'All' },
    { value: 'finish', label: 'Finishes' },
    { value: 'unused', label: 'No run' },
    { value: 'start', label: 'Starts' },
    { value: 'split', label: 'Splits' },
    { value: 'fix', label: 'Fixes' },
  ];
  return all
    .filter(
      (o) =>
        ['all', 'finish', 'start'].includes(o.value) || counts[o.value] > 0 || o.value === current,
    )
    .map((o) => ({ ...o, count: counts[o.value] }));
}

/**
 * Rows that match the search and the chips. The search matches the start of a car number, any
 * part of a driver's name, the start of a time as shown ("58.7", "1:02"), or a run number written
 * "run 12".
 * @param {readonly RawRow[]} rows
 * @param {{ text?: string, show?: RawShow, source?: string }} filters
 */
export function filterRawRows(rows, { text = '', show = 'all', source = '' }) {
  const q = text.trim().toLowerCase().replace(/^#/, '');
  const runQuery = /^run\s*(\d+)$/.exec(q);
  return rows.filter((r) => {
    if (show === 'unused' ? !r.unused : show !== 'all' && r.group !== show) return false;
    if (source && r.source !== source) return false;
    if (!q) return true;
    if (runQuery) return r.runNumber === Number(runQuery[1]);
    if (r.timeText.startsWith(q)) return true;
    const e = r.entry;
    if (!e) return false;
    return (
      e.carNumber.toLowerCase().startsWith(q) ||
      `${e.firstName} ${e.lastName}`.toLowerCase().includes(q)
    );
  });
}

/** Car numbers in the order people expect: 2 before 10, then letters ("12", "12A"). */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * Sorted rows; rows without the sort's value (a start has no time, a finish with no run has no
 * car) go last either way, and ties keep newest first.
 * @param {readonly RawRow[]} rows
 * @param {RawSort} sort
 */
export function sortRawRows(rows, { key, dir }) {
  const sign = dir === 'asc' ? 1 : -1;
  /** @param {RawRow} r @returns {string | number | null} */
  const sortValue = (r) =>
    key === 'at'
      ? r.at
      : key === 'time'
        ? r.rawMs
        : key === 'run'
          ? r.runNumber
          : (r.entry?.carNumber ?? null);
  return [...rows].sort((a, b) => {
    const va = sortValue(a);
    const vb = sortValue(b);
    if (va === null || vb === null) {
      if (va !== vb) return va === null ? 1 : -1;
    } else {
      const c =
        typeof va === 'string' && typeof vb === 'string'
          ? collator.compare(va, vb)
          : Number(va) - Number(vb);
      if (c !== 0) return sign * c;
    }
    return b.at - a.at || b.id - a.id;
  });
}

/**
 * The next sort when a column header is pressed: the same column flips, a new one starts newest
 * (time received) or smallest (car, time, run) first.
 * @param {RawSort} current
 * @param {RawSortKey} key
 * @returns {RawSort}
 */
export function nextSort(current, key) {
  if (current.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: key === 'at' ? 'desc' : 'asc' };
}

/**
 * The source choices that appear in the list (a "From" filter only helps when there are two).
 * @param {readonly RawRow[]} rows
 */
export function sourceOptions(rows) {
  const seen = new Map(rows.map((r) => [r.source, r.sourceLabel]));
  return [
    { value: '', label: 'Every source' },
    ...[...seen]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ];
}
