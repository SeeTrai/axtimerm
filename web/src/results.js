// SPDX-License-Identifier: AGPL-3.0-only

// Results for the public screens (phase 6, P6.1): the drivers and TTOD block from the public
// `results` stream, sorted the ways the screens show them. Pure functions, so they are tested
// without a browser; `composables/useEventResults.js` keeps the list live.

import { classGroupOf } from '../../server/src/domain/scoring/rankings.js';
import { formatMs } from './timeKeeper.js';

/** @typedef {import('./timeKeeper.js').Penalty} Penalty */
/** @typedef {import('../../server/src/domain/scoring/stats.js').EventStats} EventStats */

/**
 * One driver as the `results` stream sends them: who they are, and their totals and places.
 * Ranks are 0 for a driver with no counted time yet.
 * @typedef {object} ResultItem
 * @property {number} id
 * @property {string} carNumber
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} className
 * @property {string} paxClass
 * @property {boolean} isLadies
 * @property {boolean} isFun
 * @property {number | null} runGroupId
 * @property {number} bestMs
 * @property {number} bestPaxMs
 * @property {number} totalRuns
 * @property {number} countedRuns
 * @property {number} totalCones
 * @property {number} rankOverall
 * @property {number} diffOverallMs
 * @property {number} diffPrevOverallMs
 * @property {number} rankPax
 * @property {number} diffPaxMs
 * @property {number} diffPrevPaxMs
 * @property {number} rankClass
 * @property {number} diffClassMs
 * @property {number} diffPrevClassMs
 * @property {number} [classPointsE3] Event class points × 1000 (P6.5).
 * @property {number} [paxPointsE3] Event PAX points × 1000 (P6.5).
 */

/**
 * A run as the public `runs` stream and run list send it (only the fields these screens use).
 * @typedef {{ id: number, participantId: number, runNumber: number, driverRunNumber: number,
 *   status: 'Q' | 'F', rawMs: number, cones: number, penalty: Penalty, totalMs: number,
 *   paxMs: number }} ResultRun
 */

/** Short penalty marks for result tables, as rm showed them. */
export const PENALTY_MARKS = Object.freeze(
  /** @type {Record<Penalty, string>} */ ({ '': '', dnf: 'DNF', off: 'OFF', rerun: 'RRN' }),
);

/**
 * Merges a `results:update` into the results held. The server sends a driver already on the
 * board only the fields that changed (with `id`), and a driver new to the results whole.
 * @param {readonly ResultItem[]} list
 * @param {readonly (Partial<ResultItem> & { id: number })[]} items Drivers that changed.
 * @returns {ResultItem[]}
 */
export function mergeResults(list, items) {
  const changed = new Map(items.map((p) => [p.id, p]));
  const merged = list.map((p) => {
    const update = changed.get(p.id);
    return update ? { ...p, ...update } : p;
  });
  const known = new Set(list.map((p) => p.id));
  for (const p of items) {
    // Only a whole line can be added; a part for a driver not held can't be shown.
    if (!known.has(p.id) && typeof p.carNumber === 'string')
      merged.push(/** @type {ResultItem} */ (p));
  }
  return merged;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** By car number as people read them (2 before 10), then name. */
const byCar = (/** @type {ResultItem} */ a, /** @type {ResultItem} */ b) =>
  collator.compare(a.carNumber, b.carNumber) ||
  collator.compare(`${a.lastName} ${a.firstName}`, `${b.lastName} ${b.firstName}`);

/**
 * Placed drivers by `rank`, then drivers with no place yet by car number.
 * @param {readonly ResultItem[]} list
 * @param {(p: ResultItem) => number} rankOf
 */
function byRank(list, rankOf) {
  return [...list].sort((a, b) => {
    const ra = rankOf(a) || Number.POSITIVE_INFINITY;
    const rb = rankOf(b) || Number.POSITIVE_INFINITY;
    return ra === rb ? byCar(a, b) : ra - rb;
  });
}

/** @param {readonly ResultItem[]} list */
export const overallOrder = (list) => byRank(list, (p) => p.rankOverall);

/**
 * PAX order. FUN drivers never get a PAX place, so they come after everyone with one.
 * @param {readonly ResultItem[]} list
 */
export const paxOrder = (list) => byRank(list, (p) => p.rankPax);

/**
 * @typedef {{ key: string, label: string, usesPax: boolean, drivers: ResultItem[] }} ResultGroup
 */

/**
 * Class results: one group per class group (the PAX class when the class has one, as the scoring
 * does), in name order, each ranked by class place.
 * @param {readonly ResultItem[]} list
 * @returns {ResultGroup[]}
 */
export function classGroups(list) {
  /** @type {Map<string, ResultItem[]>} */
  const groups = new Map();
  for (const p of list) {
    const key = classGroupOf(p);
    const members = groups.get(key);
    if (members) members.push(p);
    else groups.set(key, [p]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => collator.compare(a, b))
    .map(([key, drivers]) => ({
      key,
      label: key,
      usesPax: drivers.some((p) => p.paxClass !== ''),
      drivers: byRank(drivers, (p) => p.rankClass),
    }));
}

/**
 * The starred drivers as one or more tables for the open tab. On the Class tab each class group
 * gets its own table, ranked the way its full group is (PAX times when anyone in the group runs
 * on PAX), so a starred driver shows the same time, place and gap as in the class list.
 * @param {readonly ResultItem[]} list All drivers.
 * @param {ReadonlySet<string>} starred Starred car numbers.
 * @param {'class' | 'pax' | 'overall' | 'group'} tab
 * @returns {{ key: string, drivers: ResultItem[], rank: 'overall' | 'pax' | 'class' | 'classPax' }[]}
 */
export function starredTables(list, starred, tab) {
  if (tab === 'class') {
    return classGroups(list)
      .map((g) => ({
        key: g.key,
        drivers: g.drivers.filter((p) => starred.has(p.carNumber)),
        rank: /** @type {'class' | 'classPax'} */ (g.usesPax ? 'classPax' : 'class'),
      }))
      .filter((t) => t.drivers.length > 0);
  }
  const mine = list.filter((p) => starred.has(p.carNumber));
  if (mine.length === 0) return [];
  return tab === 'pax'
    ? [{ key: 'pax', drivers: paxOrder(mine), rank: 'pax' }]
    : [{ key: tab, drivers: overallOrder(mine), rank: 'overall' }];
}

/**
 * Drivers by run group, in the event's run group order, each by overall place. Drivers with no
 * run group come last.
 * @param {readonly ResultItem[]} list
 * @param {readonly { id: number, name: string }[]} runGroups
 * @returns {ResultGroup[]}
 */
export function runGroupGroups(list, runGroups) {
  const known = new Set(runGroups.map((g) => g.id));
  /** @type {ResultGroup[]} */
  const groups = runGroups.map((g) => ({
    key: String(g.id),
    label: g.name,
    usesPax: false,
    drivers: overallOrder(list.filter((p) => p.runGroupId === g.id)),
  }));
  const none = list.filter((p) => p.runGroupId === null || !known.has(p.runGroupId));
  if (none.length > 0) {
    groups.push({
      key: 'none',
      label: 'No run group',
      usesPax: false,
      drivers: overallOrder(none),
    });
  }
  return groups.filter((g) => g.drivers.length > 0);
}

/**
 * Drivers whose car number, name or class contains `text` (case and accents ignored).
 * @param {readonly ResultItem[]} list
 * @param {string} text
 */
export function searchResults(list, text) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...list];
  return list.filter((p) => {
    const hay = fold(`${p.carNumber} ${p.firstName} ${p.lastName} ${p.className}`);
    return words.every((w) => hay.includes(w));
  });
}

/** @param {string} s */
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * A run's time for a result table: "45.123", "45.123+2" with cones, or the penalty mark (DNF,
 * OFF, RRN), with the time beside it when there is one.
 * @param {{ rawMs: number, cones: number, penalty: Penalty }} run
 */
export function runTimeText(run) {
  const time = run.rawMs > 0 ? formatMs(run.rawMs) : '';
  const cones = run.cones > 0 ? `+${run.cones}` : '';
  if (run.penalty)
    return [PENALTY_MARKS[run.penalty], time && `${time}${cones}`].filter(Boolean).join(' ');
  return time ? `${time}${cones}` : '—';
}

/**
 * A best or total time, or a dash when there is none.
 * @param {number} ms
 */
export const bestText = (ms) => (ms > 0 ? formatMs(ms) : '—');

/**
 * A gap to the driver ahead or the leader: "+0.512", or empty for the leader and the unplaced.
 * @param {number} ms
 */
export const gapText = (ms) => (ms > 0 ? `+${formatMs(ms)}` : '');

/**
 * The driver's run that set their best: the fastest clean run on total time. Ties go to the
 * earlier run. Null when no run counts.
 * @param {readonly ResultRun[]} runs The driver's finished runs.
 * @param {number} bestMs
 * @returns {number | null} The run's id.
 */
export function bestRunId(runs, bestMs) {
  if (!(bestMs > 0)) return null;
  const best = [...runs]
    .filter((r) => r.status === 'F' && !r.penalty && r.totalMs === bestMs)
    .sort((a, b) => a.runNumber - b.runNumber)[0];
  return best?.id ?? null;
}

/**
 * Each driver's finished runs, by driver run number.
 * @param {readonly ResultRun[]} runs
 * @returns {Map<number, ResultRun[]>}
 */
export function runsByDriver(runs) {
  /** @type {Map<number, ResultRun[]>} */
  const map = new Map();
  for (const r of runs) {
    if (r.status !== 'F') continue;
    const list = map.get(r.participantId);
    if (list) list.push(r);
    else map.set(r.participantId, [r]);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.driverRunNumber - b.driverRunNumber || a.runNumber - b.runNumber);
  }
  return map;
}

/**
 * @typedef {{ key: string, label: string, driver: ResultItem | null, text: string }} StatCard
 */

/** The TTOD cards, in the order the screens show them. */
const STAT_CARDS = /** @type {const} */ ([
  ['ttod', 'Top time of the day'],
  ['pax', 'PAX top time'],
  ['womens', "Ladies' top time"],
  ['mens', "Men's top time"],
  ['fun', 'FUN top time'],
  ['coneKiller', 'Cone killer'],
  ['mostDnfs', 'Most DNFs'],
  ['mostReruns', 'Most reruns'],
]);

/** How a count reads on its card: one and many. */
const COUNT_WORDS = /** @type {Record<string, [string, string]>} */ ({
  coneKiller: ['cone', 'cones'],
  mostDnfs: ['DNF', 'DNFs'],
  mostReruns: ['rerun', 'reruns'],
});

/**
 * TTOD and fun cards from the stream's stats block, with the drivers looked up. A category nobody
 * has qualified for yet is left out.
 * @param {EventStats | null | undefined} stats
 * @param {readonly ResultItem[]} list
 * @returns {StatCard[]}
 */
export function statCards(stats, list) {
  if (!stats) return [];
  const byId = new Map(list.map((p) => [p.id, p]));
  /** @type {StatCard[]} */
  const cards = [];
  for (const [key, label] of STAT_CARDS) {
    const stat = stats[key];
    if (!stat || stat.participantId === null) continue;
    const driver = byId.get(Number(stat.participantId)) ?? null;
    if (!driver) continue;
    const text =
      'count' in stat
        ? stat.count > 0
          ? `${stat.count} ${COUNT_WORDS[key][stat.count === 1 ? 0 : 1]}`
          : ''
        : bestText(stat.ms);
    if (text) cards.push({ key, label, driver, text });
  }
  return cards;
}

/** Where a phone keeps the car numbers its owner starred. */
export const STARRED_KEY = 'axtime.results.starred';

/**
 * The starred car numbers kept on this device.
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 * @returns {Set<string>}
 */
export function loadStarred(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(STARRED_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((n) => typeof n === 'string') : []);
  } catch {
    return new Set();
  }
}

/**
 * Stars or unstars a car number and keeps the choice on this device.
 * @param {ReadonlySet<string>} starred
 * @param {string} carNumber
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @returns {Set<string>}
 */
export function toggleStarred(starred, carNumber, storage) {
  const next = new Set(starred);
  if (next.has(carNumber)) next.delete(carNumber);
  else next.add(carNumber);
  try {
    storage?.setItem(STARRED_KEY, JSON.stringify([...next]));
  } catch {
    // Private browsing or a full disk: the star still works until the page closes.
  }
  return next;
}

/** The live results page's tabs; class is the default (what drivers check first). */
export const RESULT_TABS = Object.freeze([
  { key: 'class', label: 'Class' },
  { key: 'pax', label: 'PAX' },
  { key: 'overall', label: 'Overall' },
  { key: 'group', label: 'Run group' },
]);

/**
 * The tab named in the address (`?tab=pax`), or class.
 * @param {unknown} value
 * @returns {'class' | 'pax' | 'overall' | 'group'}
 */
export function tabOf(value) {
  const key = Array.isArray(value) ? value[0] : value;
  return /** @type {any} */ (RESULT_TABS.some((t) => t.key === key) ? key : 'class');
}

/**
 * "Updated 3 s ago" for the results page.
 * @param {number | null} at When the last results arrived (device clock).
 * @param {number} now
 */
export function updatedText(at, now) {
  if (at === null) return 'Waiting for results…';
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 5) return 'Updated just now';
  if (s < 60) return `Updated ${s} s ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `Updated ${m} min ago` : 'Updated over an hour ago';
}

/** Where the last results seen on this device are kept, for opening offline (P6.7). */
export const RESULTS_CACHE_KEY = 'axtime.results.last';

/**
 * @typedef {{ eventId: number, items: ResultItem[], stats: EventStats | null, at: number }} ResultsCache
 */

/**
 * The last results kept for this event, or null (none, another event's, or unreadable).
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 * @param {number} eventId
 * @returns {ResultsCache | null}
 */
export function loadResultsCache(storage, eventId) {
  try {
    const cached = JSON.parse(storage?.getItem(RESULTS_CACHE_KEY) ?? 'null');
    if (cached?.eventId !== eventId || !Array.isArray(cached.items)) return null;
    return {
      eventId,
      items: cached.items,
      stats: cached.stats ?? null,
      at: Number(cached.at) || 0,
    };
  } catch {
    return null;
  }
}

/**
 * Keeps one event's results on this device (only the last event, so it stays small). A full or
 * blocked storage just means no offline copy.
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @param {ResultsCache} cache
 */
export function saveResultsCache(storage, cache) {
  try {
    storage?.setItem(RESULTS_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // No room or no storage: the page still works online.
  }
}
