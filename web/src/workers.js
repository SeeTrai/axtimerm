// SPDX-License-Identifier: AGPL-3.0-only

// Worker check-ins on the web (phase-03 P3.7): keeping the live list and grouping it by station.

/** @typedef {import('./api/workers.js').WorkerCheckin} WorkerCheckin */

/**
 * @param {readonly WorkerCheckin[]} list
 * @param {WorkerCheckin} checkin
 * @returns {WorkerCheckin[]} A new list, in the order they were made.
 */
export function upsertWorker(list, checkin) {
  return [...list.filter((c) => c.id !== checkin.id), checkin].sort((a, b) => a.id - b.id);
}

/** @param {readonly WorkerCheckin[]} list @param {number} id @returns {WorkerCheckin[]} */
export const removeWorker = (list, id) => list.filter((c) => c.id !== id);

/**
 * Drop the check-ins of a deleted entry (the server deletes them with it).
 * @param {readonly WorkerCheckin[]} list
 * @param {number} participantId
 * @returns {WorkerCheckin[]}
 */
export const removeWorkersOf = (list, participantId) =>
  list.filter((c) => c.participantId !== participantId);

/**
 * The club's stations with who is on each in one session, plus any station a check-in names that
 * the club has since removed (so nobody disappears).
 * @param {readonly string[]} stations
 * @param {readonly WorkerCheckin[]} list
 * @param {number} session
 * @returns {{ station: string, workers: WorkerCheckin[] }[]}
 */
export function stationBoard(stations, list, session) {
  const inSession = list.filter((c) => c.session === session);
  const names = [...stations];
  for (const c of inSession) if (!names.includes(c.station)) names.push(c.station);
  return names.map((station) => ({
    station,
    workers: inSession
      .filter((c) => c.station === station)
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

/**
 * The address a PIN card's QR code opens. The PIN goes after `#`, which browsers never send to
 * the server, so it doesn't end up in logs. On the server's own screen ("localhost") the card
 * uses the first network address instead, since a phone can't open localhost.
 * @param {{ origin: string, lanUrls: readonly string[], clubShort: string, eventId: number, role: string, pin: string }} card
 * @returns {string}
 */
export function pinLoginUrl({ origin, lanUrls, clubShort, eventId, role, pin }) {
  const local = /\/\/(localhost|127\.|\[::1\])/.test(origin);
  const base = local && lanUrls.length > 0 ? lanUrls[0] : origin;
  const params = new URLSearchParams({ role, pin });
  return `${base}/c/${encodeURIComponent(clubShort)}/events/${eventId}/login#${params}`;
}

/**
 * Role and PIN from a card's link (see pinLoginUrl).
 * @param {string} hash `location.hash`, with or without the leading `#`.
 * @returns {{ role: string, pin: string }}
 */
export function readPinHash(hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  return { role: params.get('role') ?? '', pin: params.get('pin') ?? '' };
}

/** Where each PIN role starts after logging in (path under the event). */
export const ROLE_HOME = Object.freeze({
  car_queuer: 'queue',
  cone_counter: 'cones',
  time_keeper: 'time-keeper',
  registrar: 'registration',
  tech_inspector: 'tech',
  worker_checkin: 'workers',
});

/**
 * How long before a role sign-in ends its screen starts warning. The Time Keeper gets longer, so
 * the warning comes between runs, not as the timing desk loses its login mid-run.
 * @param {string} role
 */
export const signInWarnMs = (role) => (role === 'time_keeper' ? 60 : 30) * 60 * 1000;

/**
 * Whether to warn that a role (PIN) sign-in ends soon, and the minutes left (rounded up, at
 * least 1).
 * @param {number | null} endsAt When the sign-in ends, on this device's clock; null for logins
 *   that don't end on their own (user accounts slide while used).
 * @param {string} role
 * @param {number} now
 * @returns {{ minutesLeft: number } | null}
 */
export function signInWarning(endsAt, role, now) {
  if (endsAt === null) return null;
  const left = endsAt - now;
  if (left > signInWarnMs(role)) return null;
  return { minutesLeft: Math.max(1, Math.ceil(left / 60_000)) };
}
