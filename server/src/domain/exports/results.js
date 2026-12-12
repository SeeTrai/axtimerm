// SPDX-License-Identifier: AGPL-3.0-only

// Results exports (phase 6, P6.6; replaces rm's /api/event/export/:id and data-export.js): the
// results CSV with one column per run, the all-runs CSV for scoring audits, and a self-contained
// HTML results page. Pure: the API reads the event and hands everything in. Columns are
// documented in docs/exports.md. Times are written in seconds with three decimals ("45.123"),
// as rm did, so spreadsheets read them as numbers.

import { classGroupOf } from '../scoring/rankings.js';

/** @typedef {import('../scoring/types.js').Penalty} Penalty */

/**
 * An entry with its cached results, as the API reads it.
 * @typedef {{
 *   id: number, firstName: string, lastName: string, carNumber: string, carYear: number | null,
 *   carMake: string, carModel: string, carColor: string, className: string, paxClass: string,
 *   isFun: boolean, isRookie: boolean, isPlaceholder: boolean,
 *   bestMs: number, bestPaxMs: number, totalRuns: number,
 *   rankOverall: number, diffOverallMs: number, diffPrevOverallMs: number,
 *   rankPax: number, diffPaxMs: number, diffPrevPaxMs: number,
 *   rankClass: number, diffClassMs: number, diffPrevClassMs: number,
 * }} ExportEntry
 */

/**
 * A run as the API reads it (`runs.listByEvent`).
 * @typedef {{
 *   id: number, participantId: number, runNumber: number, driverRunNumber: number,
 *   session: number, status: 'Q' | 'F', rawMs: number, cones: number, penalty: Penalty,
 *   totalMs: number, paxMs: number, splits: number[], coneHits: { station: number, cones: number }[],
 * }} ExportRun
 */

/** @typedef {'overall' | 'pax' | 'class'} Board */
/** @typedef {'combined' | 'separate'} PenaltyColumn */

export const BOARDS = /** @type {const} */ (['overall', 'pax', 'class']);
export const PENALTY_COLUMNS = /** @type {const} */ (['combined', 'separate']);

/** Penalty words, as rm wrote them in its export. */
const PENALTY_WORDS = Object.freeze(
  /** @type {Record<Penalty, string>} */ ({ '': '', dnf: 'DNF', off: 'OFF', rerun: 'RERUN' }),
);

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * Milliseconds as seconds with three decimals: 45123 → "45.123", 61000 → "61.000".
 * @param {number} ms
 */
export const seconds = (ms) => `${Math.floor(ms / 1000)}.${String(ms % 1000).padStart(3, '0')}`;

/** @param {ExportEntry} p */
const carText = (p) =>
  [p.carYear ?? '', p.carMake, p.carModel, p.carColor ? `(${p.carColor})` : '']
    .filter((x) => x !== '')
    .join(' ');

/** @param {ExportEntry} a @param {ExportEntry} b */
const byCar = (a, b) => collator.compare(a.carNumber, b.carNumber) || a.id - b.id;

/**
 * Entries in board order: placed drivers by place, then the rest by car number. The class board
 * goes class group by class group (as the results page does), each by class place.
 * @param {readonly ExportEntry[]} entries
 * @param {Board} board
 * @returns {ExportEntry[]}
 */
export function boardOrder(entries, board) {
  /** @param {(p: ExportEntry) => number} rankOf */
  const byRank = (rankOf) => (/** @type {ExportEntry} */ a, /** @type {ExportEntry} */ b) =>
    (rankOf(a) || Number.POSITIVE_INFINITY) - (rankOf(b) || Number.POSITIVE_INFINITY) ||
    byCar(a, b);
  const list = [...entries];
  if (board === 'overall') return list.sort(byRank((p) => p.rankOverall));
  if (board === 'pax') return list.sort(byRank((p) => p.rankPax));
  return list.sort(
    (a, b) =>
      collator.compare(classGroupOf(a), classGroupOf(b)) || byRank((p) => p.rankClass)(a, b),
  );
}

/**
 * Entries worth exporting: everyone registered, except "UNKNOWN DRIVER" placeholders that never
 * finished a run.
 * @param {readonly ExportEntry[]} entries
 * @param {ReadonlyMap<number, readonly ExportRun[]>} runsByEntry
 */
const exported = (entries, runsByEntry) =>
  entries.filter((p) => !p.isPlaceholder || (runsByEntry.get(p.id)?.length ?? 0) > 0);

/**
 * Each entry's finished runs in run order.
 * @param {readonly ExportRun[]} runs
 * @returns {Map<number, ExportRun[]>}
 */
export function finishedRunsByEntry(runs) {
  /** @type {Map<number, ExportRun[]>} */
  const out = new Map();
  for (const r of [...runs].sort((a, b) => a.runNumber - b.runNumber)) {
    if (r.status !== 'F') continue;
    const list = out.get(r.participantId) ?? [];
    list.push(r);
    out.set(r.participantId, list);
  }
  return out;
}

/** @param {ExportRun} r */
const combinedRun = (r) =>
  r.penalty ? PENALTY_WORDS[r.penalty] : `${seconds(r.rawMs)}${r.cones > 0 ? ` +${r.cones}` : ''}`;

/** @param {ExportRun} r */
function penaltyText(r) {
  if (r.penalty === 'rerun') return r.cones > 0 ? `RERUN ${r.cones}` : 'RERUN';
  if (r.penalty) return PENALTY_WORDS[r.penalty];
  return r.cones > 0 ? String(r.cones) : '';
}

/**
 * The results CSV as rows (header first), in rm's columns plus nothing new: name, member number,
 * car, class, best and best indexed, class/PAX/overall place, rookie, then each finished run
 * ("45.123 +2", DNF, OFF, RERUN), or with `separate` a raw time column and a penalty column per
 * run. A driver with runs but no clean one shows "DNF" as best; a missing value is an empty cell.
 * @param {{
 *   entries: readonly ExportEntry[], runs: readonly ExportRun[],
 *   memberNumbers: ReadonlyMap<number, string>, board: Board, penaltyColumn: PenaltyColumn,
 * }} input
 * @returns {string[][]}
 */
export function resultsCsvRows({ entries, runs, memberNumbers, board, penaltyColumn }) {
  const runsByEntry = finishedRunsByEntry(runs);
  const list = boardOrder(exported(entries, runsByEntry), board);
  const maxRuns = Math.max(0, ...list.map((p) => runsByEntry.get(p.id)?.length ?? 0));
  const separate = penaltyColumn === 'separate';
  const header = [
    'FirstName',
    'LastName',
    'MemberNumber',
    'CarNumber',
    'Car',
    'Class',
    'Best',
    'Best Indexed',
    'ClassRank',
    'IndexRank',
    'OverallRank',
    'Rookie',
  ];
  for (let i = 1; i <= maxRuns; i++) {
    header.push(`Run ${i}`);
    if (separate) header.push(`Run ${i} Pen`);
  }
  // rm wrote "-" for nothing; a cell starting with "-" gets defused like a formula (csv.js), so
  // an empty cell it is.
  /** @param {number} rank */
  const place = (rank) => (rank > 0 ? String(rank) : '');
  const rows = list.map((p) => {
    const own = runsByEntry.get(p.id) ?? [];
    const row = [
      p.firstName,
      p.lastName,
      memberNumbers.get(p.id) ?? '',
      p.carNumber,
      carText(p),
      p.className,
      p.bestMs > 0 ? seconds(p.bestMs) : own.length > 0 ? 'DNF' : '',
      p.bestPaxMs > 0 && !p.isFun ? seconds(p.bestPaxMs) : '',
      place(p.rankClass),
      place(p.rankPax),
      place(p.rankOverall),
      p.isRookie ? 'yes' : '',
    ];
    for (const r of own) {
      if (separate) row.push(r.rawMs > 0 ? seconds(r.rawMs) : '', penaltyText(r));
      else row.push(combinedRun(r));
    }
    // Every row has every column, so strict CSV readers take the file.
    while (row.length < header.length) row.push('');
    return row;
  });
  return [header, ...rows];
}

/**
 * Every finished run, in run order, for checking the scoring by hand: who, raw time, cones,
 * penalty, the total and PAX time scoring used, splits and cones by station ("3:1 5:2").
 * @param {{ entries: readonly ExportEntry[], runs: readonly ExportRun[] }} input
 * @returns {string[][]}
 */
export function allRunsCsvRows({ entries, runs }) {
  const byId = new Map(entries.map((p) => [p.id, p]));
  const finished = [...runs]
    .filter((r) => r.status === 'F')
    .sort((a, b) => a.runNumber - b.runNumber);
  const maxSplits = Math.max(0, ...finished.map((r) => r.splits.length));
  const header = [
    'Run',
    'DriverRun',
    'Session',
    'CarNumber',
    'FirstName',
    'LastName',
    'Class',
    'Raw',
    'Cones',
    'Penalty',
    'Total',
    'PAX',
  ];
  for (let i = 1; i <= maxSplits; i++) header.push(`Split ${i}`);
  header.push('ConesByStation');
  const rows = finished.map((r) => {
    const p = byId.get(r.participantId);
    const row = [
      String(r.runNumber),
      // A rerun shares its number with the run that replaces it; only that one shows it.
      r.penalty !== 'rerun' && r.driverRunNumber > 0 ? String(r.driverRunNumber) : '',
      String(r.session),
      p?.carNumber ?? '',
      p?.firstName ?? '',
      p?.lastName ?? '',
      p?.className ?? '',
      r.rawMs > 0 ? seconds(r.rawMs) : '',
      String(r.cones),
      PENALTY_WORDS[r.penalty],
      r.totalMs > 0 ? seconds(r.totalMs) : '',
      r.paxMs > 0 ? seconds(r.paxMs) : '',
    ];
    for (let i = 0; i < maxSplits; i++) row.push(r.splits[i] ? seconds(r.splits[i]) : '');
    row.push(
      r.coneHits
        .filter((h) => h.cones > 0)
        .map((h) => `${h.station === 0 ? '?' : h.station}:${h.cones}`)
        .join(' '),
    );
    return row;
  });
  return [header, ...rows];
}

/** Combined boards of a multi-day event (phase-14 P14.5), on day 2 and later. */
export const COMBINED_BOARDS = /** @type {const} */ ([
  'combined-overall',
  'combined-pax',
  'combined-class',
]);

/**
 * @typedef {{
 *   id: number, firstName: string, lastName: string, carNumber: string, className: string,
 *   paxClass: string, isFun: boolean, combinedMs: number, combinedPaxMs: number, combinedDays: number,
 *   rankCombinedOverall: number, rankCombinedPax: number, rankCombinedClass: number,
 *   combinedFlags: number, dayBestsMs: readonly number[],
 * }} CombinedLine
 */

/**
 * A combined board as CSV: one column per day's best, the combined time and PAX time, and the
 * three combined places. Placed drivers first in board order, then the rest by days with a time,
 * then combined time. A day with no time is empty.
 * @param {{ lines: readonly CombinedLine[], days: readonly { name: string }[], board: typeof COMBINED_BOARDS[number] }} input
 * @returns {string[][]}
 */
export function combinedCsvRows({ lines, days, board }) {
  /** @param {CombinedLine} p */
  const rankOf = (p) =>
    board === 'combined-overall'
      ? p.rankCombinedOverall
      : board === 'combined-pax'
        ? p.rankCombinedPax
        : p.rankCombinedClass;
  /** @param {CombinedLine} a @param {CombinedLine} b */
  const order = (a, b) =>
    (rankOf(a) || Number.POSITIVE_INFINITY) - (rankOf(b) || Number.POSITIVE_INFINITY) ||
    b.combinedDays - a.combinedDays ||
    a.combinedMs - b.combinedMs ||
    collator.compare(a.carNumber, b.carNumber) ||
    a.id - b.id;
  const list = [...lines].sort((a, b) =>
    board === 'combined-class'
      ? collator.compare(classGroupOf(a), classGroupOf(b)) || order(a, b)
      : order(a, b),
  );
  /** @param {number} rank */
  const place = (rank) => (rank > 0 ? String(rank) : '');
  const header = [
    'FirstName',
    'LastName',
    'CarNumber',
    'Class',
    ...days.map((_, i) => `Day ${i + 1}`),
    'Combined',
    'Combined Indexed',
    'Days',
    'ClassRank',
    'IndexRank',
    'OverallRank',
    'Changed class',
  ];
  const rows = list.map((p) => [
    p.firstName,
    p.lastName,
    p.carNumber,
    p.className,
    ...days.map((_, i) => ((p.dayBestsMs[i] ?? 0) > 0 ? seconds(p.dayBestsMs[i]) : '')),
    p.combinedMs > 0 ? seconds(p.combinedMs) : '',
    p.combinedPaxMs > 0 && !p.isFun ? seconds(p.combinedPaxMs) : '',
    String(p.combinedDays),
    place(p.rankCombinedClass),
    place(p.rankCombinedPax),
    place(p.rankCombinedOverall),
    p.combinedFlags & 1 ? 'yes' : '',
  ]);
  return [header, ...rows];
}
