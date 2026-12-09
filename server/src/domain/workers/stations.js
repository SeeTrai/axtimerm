// SPDX-License-Identifier: AGPL-3.0-only

/** rm's standard worker stations (rm-findings.md §1, "Worker stations"). */
export const DEFAULT_STATIONS = Object.freeze([
  'Gate Keeper',
  'Time Keeper',
  'Cone Counter',
  'Car Queuer',
  'Announcer',
  'Course Setup',
  'Starter',
  'Timing Slips',
  'Grid or Paddock',
  'Other',
  ...Array.from({ length: 12 }, (_, i) => `Course #${i + 1}`),
]);

/** The most stations a club may list. */
export const MAX_STATIONS = 60;

/**
 * A club's worker stations (phase-03 P3.7): its own list from club settings, or rm's standard
 * list when it has none.
 * @param {{ settings: Record<string, unknown> }} club
 * @returns {string[]}
 */
export function stationsOf(club) {
  const own = club.settings.workerStations;
  return Array.isArray(own) && own.length > 0 && own.every((s) => typeof s === 'string')
    ? [...own]
    : [...DEFAULT_STATIONS];
}

/**
 * Tidy a typed station list: trims, drops blanks and repeats (ignoring case), keeps the order.
 * @param {readonly string[]} list
 * @returns {string[]}
 */
export function normalizeStations(list) {
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {string[]} */
  const out = [];
  for (const raw of list) {
    const name = raw.trim().replace(/\s+/g, ' ');
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Roles that can get an event PIN: the event-day roles, not the admins (phase-03 P3.7). */
export const PIN_ROLES = Object.freeze([
  'time_keeper',
  'registrar',
  'car_queuer',
  'cone_counter',
  'tech_inspector',
  'worker_checkin',
]);

/**
 * When an event's PINs stop working by default: the end of the event's day in local time, as
 * phase-01 set for worker sessions. The caller passes how to find local midnight, so this stays
 * pure.
 * @param {string} date 'YYYY-MM-DD'
 * @param {(y: number, m: number, d: number) => number} localMidnight Epoch ms of local midnight.
 * @returns {number}
 */
export function endOfEventDay(date, localMidnight) {
  const [y, m, d] = date.split('-').map(Number);
  return localMidnight(y, m - 1, d + 1);
}
