// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, patch, post } from './client.js';

/**
 * An event entry, as the API sends it (server/src/db/repos/participants.js).
 * @typedef {object} Participant
 * @property {number} id
 * @property {number} eventId
 * @property {number | null} memberId
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} carNumber
 * @property {number | null} carYear
 * @property {string} carMake
 * @property {string} carModel
 * @property {string} carColor
 * @property {string} className
 * @property {string} paxClass
 * @property {number} paxIndexE4
 * @property {boolean} isLadies
 * @property {boolean} isFun
 * @property {number | null} runGroupId
 * @property {boolean} checkedIn
 * @property {boolean} teched
 * @property {string} techNote
 * @property {boolean} paid
 * @property {boolean} isRookie
 * @property {string} workerRole
 * @property {string} externalId
 * @property {string} notes
 * @property {string} entryCode The code on the entry's label, for scanners (issue #157).
 * @property {number | null} previousDayParticipantId The same driver's entry on the day before,
 *   on a later day of a multi-day event (phase-14).
 */

/**
 * An entry of the day before, for linking on a later day (phase-14).
 * @typedef {object} PreviousDayEntry
 * @property {number} id
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} carNumber
 * @property {string} className
 * @property {string} paxClass
 * @property {number} bestMs
 * @property {number | null} linkedFromId This day's entry linked to it.
 */

/**
 * @param {number} eventId
 * @returns {Promise<{ event: { id: number, name: string, date: string, dayNumber: number } | null, items: PreviousDayEntry[] }>}
 */
export const previousDay = (eventId) => get(`/events/${eventId}/previous-day`);

/**
 * Carry the day before's entries into this day (phase-14).
 * @param {number} eventId
 * @param {{ keepPaid?: boolean, keepTech?: boolean }} [options]
 * @returns {Promise<{ created: number, linked: number, skipped: { name: string, carNumber: string, reason: string }[] }>}
 */
export const carryOver = (eventId, options = {}) => post(`/events/${eventId}/carry-over`, options);

/**
 * @param {number} eventId
 * @returns {Promise<{ full: boolean, items: Participant[] }>}
 */
export const listParticipants = (eventId) => get(`/events/${eventId}/participants`);

/**
 * The entry a scanned label code names (issue #157). The public entry unless the session may see
 * the full list; `queuedRunId` is its run in line or on course.
 * @param {number} eventId
 * @param {string} code
 * @returns {Promise<{ code: string, full: boolean, entry: Participant, queuedRunId: number | null }>}
 */
export const lookupEntryCode = (eventId, code) =>
  get(`/events/${eventId}/entry-code?code=${encodeURIComponent(code)}`);

// Writes return the registration stream's `seq` for the change, so a screen can skip a response
// that the live stream has already overtaken.

/** @param {number} eventId @param {object} body @returns {Promise<{ participant: Participant, seq: number }>} */
export const register = (eventId, body) => post(`/events/${eventId}/participants`, body);

/** @param {number} id @param {object} changes @returns {Promise<{ participant: Participant, seq: number }>} */
export const updateParticipant = (id, changes) => patch(`/participants/${id}`, changes);

/**
 * Removes an entry. A driver with finished runs needs `force` (and an event manager): their runs
 * go too.
 * @param {number} id @param {{ force?: boolean }} [options]
 * @returns {Promise<{ id: number, seq: number }>}
 */
export const deleteParticipant = (id, { force = false } = {}) =>
  del(`/participants/${id}${force ? '?force=1' : ''}`);

/**
 * @typedef {object} NumberCheck
 * @property {boolean} available
 * @property {boolean} uniquePerClass
 * @property {{ id: number, firstName: string, lastName: string, carNumber: string, className: string }[]} taken
 * @property {{ id: number, firstName: string, lastName: string, dedicatedClass: string }[]} dedicated
 */

/**
 * @param {number} eventId
 * @param {{ number: string, className?: string, excludeId?: number, memberId?: number }} query
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<NumberCheck>}
 */
export function checkCarNumber(eventId, { number, className = '', excludeId, memberId }, options) {
  const params = new URLSearchParams({ number, className });
  if (excludeId !== undefined) params.set('excludeId', String(excludeId));
  if (memberId !== undefined) params.set('memberId', String(memberId));
  return get(`/events/${eventId}/car-number-check?${params}`, options);
}

/**
 * @typedef {object} RegImportPreview
 * @property {string[]} headers
 * @property {string[]} sample The first data row.
 * @property {string} separator
 * @property {(string | null)[]} mapping
 * @property {{ id: string, label: string }[]} fields
 * @property {{ register: number, skip: number, newMembers: number }} counts
 * @property {{ line: number, action: 'register' | 'skip', name: string, carNumber: string, className: string, memberId: number | null, newMember: boolean, addCar: boolean, reason: string, warnings: string[] }[]} items
 * @property {string} [mappingProblem] Set when required columns aren't chosen yet; nothing is
 *   planned until they are.
 */

/**
 * @typedef {object} RegImportBody
 * @property {string} csv
 * @property {(string | null)[]} [mapping]
 * @property {boolean} [createMembers]
 * @property {boolean} [updateMemberCars]
 */

/**
 * What each row of a registration file would do. Changes nothing.
 * @param {number} eventId
 * @param {RegImportBody} body
 * @returns {Promise<RegImportPreview>}
 */
export const previewImport = (eventId, body) =>
  post(`/events/${eventId}/participants/import?mode=preview`, body);

/**
 * @param {number} eventId
 * @param {RegImportBody} body
 * @returns {Promise<{ counts: { registered: number, skipped: number, membersCreated: number, carsAdded: number } }>}
 */
export const applyImport = (eventId, body) =>
  post(`/events/${eventId}/participants/import?mode=apply`, body);

/** @param {number} id @param {boolean} value @returns {Promise<{ participant: Participant, seq: number }>} */
export const setCheckedIn = (id, value) => post(`/participants/${id}/check-in`, { value });

/** @param {number} id @param {boolean} value @returns {Promise<{ participant: Participant, seq: number }>} */
export const setPaid = (id, value) => post(`/participants/${id}/paid`, { value });

/**
 * @param {number} id
 * @param {boolean} value
 * @param {string} [note] Left as it was when not given.
 * @returns {Promise<{ participant: Participant, seq: number }>}
 */
export const setTeched = (id, value, note) =>
  post(`/participants/${id}/tech`, note === undefined ? { value } : { value, note });

/**
 * The member's saved cars, for picking one at check-in.
 * @param {number} id
 * @returns {Promise<{ items: import('./members.js').MemberCar[] }>}
 */
export const memberCars = (id) => get(`/participants/${id}/cars`);

/**
 * Members to register, found through the event (works for event-scoped PIN logins too).
 * @param {number} eventId
 * @param {string} q
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{ items: Pick<import('./members.js').Member, 'id' | 'firstName' | 'lastName' | 'clubMemberNo' | 'dedicatedNumber' | 'dedicatedClass' | 'lastClass' | 'cars'>[] }>}
 */
export const searchMembersToRegister = (eventId, q, options) =>
  get(`/events/${eventId}/member-search?${new URLSearchParams({ q, limit: '8' })}`, options);
