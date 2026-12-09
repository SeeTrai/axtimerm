// SPDX-License-Identifier: AGPL-3.0-only

// Pure helpers for the registration page: keep the list in order as live updates arrive, and
// filter it. Kept out of the .vue file so they can be unit tested.

import { EVENTS } from '../../server/src/realtime/events.js';

/** @typedef {import('./api/participants.js').Participant} Participant */

/**
 * The server's order: car number as a number, then as text, then last name.
 * @param {Participant} a
 * @param {Participant} b
 */
export function byCarNumber(a, b) {
  const na = Number.parseInt(a.carNumber, 10);
  const nb = Number.parseInt(b.carNumber, 10);
  const ia = Number.isNaN(na) ? 0 : na;
  const ib = Number.isNaN(nb) ? 0 : nb;
  return (
    ia - ib ||
    (a.carNumber < b.carNumber ? -1 : a.carNumber > b.carNumber ? 1 : 0) ||
    a.lastName.localeCompare(b.lastName, undefined, { sensitivity: 'base' }) ||
    a.id - b.id
  );
}

/**
 * A new list with this entry added or replaced. Does not change `items`.
 * @param {readonly Participant[]} items
 * @param {Participant} participant
 * @returns {Participant[]}
 */
export function upsertEntry(items, participant) {
  return [...items.filter((p) => p.id !== participant.id), participant].sort(byCarNumber);
}

/**
 * @param {readonly Participant[]} items
 * @param {number} id
 * @returns {Participant[]}
 */
export const removeEntry = (items, id) => items.filter((p) => p.id !== id);

/**
 * @typedef {object} RegFilter
 * @property {string} text Name, car number or class.
 * @property {boolean} unpaid
 * @property {boolean} notCheckedIn
 * @property {string} runGroupId '' = any, 'none' = no run group, otherwise an id.
 */

/**
 * @param {readonly Participant[]} items
 * @param {RegFilter} filter
 * @returns {Participant[]}
 */
export function filterEntries(items, { text, unpaid, notCheckedIn, runGroupId }) {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((p) => {
    if (unpaid && p.paid) return false;
    if (notCheckedIn && p.checkedIn) return false;
    if (runGroupId === 'none' && p.runGroupId !== null) return false;
    if (runGroupId !== '' && runGroupId !== 'none' && p.runGroupId !== Number(runGroupId)) {
      return false;
    }
    const haystack = `${p.firstName} ${p.lastName} ${p.carNumber} ${p.className}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/**
 * Car text for the list: "2019 Mazda MX-5 (Red)".
 * @param {Pick<Participant, 'carYear' | 'carMake' | 'carModel' | 'carColor'>} p
 */
export function entryCarText(p) {
  const car = [p.carYear ?? '', p.carMake, p.carModel].filter(Boolean).join(' ');
  return p.carColor ? `${car} (${p.carColor})`.trim() : car;
}

/**
 * The register / edit form, all strings for the inputs.
 * @typedef {object} EntryForm
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} carNumber
 * @property {string} className
 * @property {string} runGroupId '' = by class (new entries) or none, otherwise an id.
 * @property {string} carYear
 * @property {string} carMake
 * @property {string} carModel
 * @property {string} carColor
 * @property {boolean} paid
 * @property {boolean} isRookie
 * @property {string} workerRole
 * @property {string} notes
 * @property {boolean} createMember
 */

/**
 * Form values for a new entry (from a member's record, when there is one) or an existing entry.
 * @param {{ member?: Pick<import('./api/members.js').Member, 'firstName' | 'lastName' | 'dedicatedNumber' | 'dedicatedClass' | 'lastClass' | 'cars'> | null, entry?: Participant | null }} [from]
 * @returns {EntryForm}
 */
export function toEntryForm({ member = null, entry = null } = {}) {
  if (entry) {
    return {
      firstName: entry.firstName,
      lastName: entry.lastName,
      carNumber: entry.carNumber,
      className: entry.className,
      runGroupId: entry.runGroupId === null ? '' : String(entry.runGroupId),
      carYear: entry.carYear === null ? '' : String(entry.carYear),
      carMake: entry.carMake,
      carModel: entry.carModel,
      carColor: entry.carColor,
      paid: entry.paid,
      isRookie: entry.isRookie,
      workerRole: entry.workerRole,
      notes: entry.notes,
      createMember: false,
    };
  }
  const car = member?.cars[0];
  return {
    firstName: member?.firstName ?? '',
    lastName: member?.lastName ?? '',
    carNumber: member?.dedicatedNumber ?? '',
    className: member ? member.dedicatedClass || member.lastClass : '',
    runGroupId: '',
    carYear: car?.year == null ? '' : String(car.year),
    carMake: car?.make ?? '',
    carModel: car?.model ?? '',
    carColor: car?.color ?? '',
    paid: false,
    isRookie: false,
    workerRole: '',
    notes: '',
    // New drivers usually come back, so keep them as members unless the registrar says not to.
    createMember: !member,
  };
}

/**
 * Check the form and build the request body. Field errors use the API's field names.
 * @param {EntryForm} form
 * @param {{ isNew: boolean, memberId?: number | null }} options
 * @returns {{ body: Record<string, unknown>, errors: Record<string, string> }}
 */
export function fromEntryForm(form, { isNew, memberId = null }) {
  /** @type {Record<string, string>} */
  const errors = {};
  const firstName = form.firstName.trim();
  const lastName = form.lastName.trim();
  const carNumber = form.carNumber.trim();
  if (!firstName) errors.firstName = 'Enter a name';
  if (!lastName) errors.lastName = 'Enter a name';
  if (!carNumber) errors.carNumber = 'Enter a car number';
  if (!form.className) errors.className = 'Choose a class';
  /** @type {number | null} */
  let carYear = null;
  if (form.carYear.trim()) {
    carYear = Number(form.carYear);
    if (!Number.isInteger(carYear) || carYear < 1900 || carYear > 2100) {
      errors.carYear = 'Enter a year from 1900 to 2100';
    }
  }
  /** @type {Record<string, unknown>} */
  const body = {
    firstName,
    lastName,
    carNumber,
    className: form.className,
    carYear,
    carMake: form.carMake.trim(),
    carModel: form.carModel.trim(),
    carColor: form.carColor.trim(),
    paid: form.paid,
    isRookie: form.isRookie,
    workerRole: form.workerRole.trim(),
    notes: form.notes.trim(),
  };
  if (form.runGroupId !== '') body.runGroupId = Number(form.runGroupId);
  else if (!isNew) body.runGroupId = null;
  if (isNew) {
    if (memberId !== null) body.memberId = memberId;
    else body.createMember = form.createMember;
  }
  return { body, errors };
}

/** Fields the check-in desk may change (server CHECKIN_FIELDS). */
const CHECKIN_KEYS = [
  'carNumber',
  'className',
  'carYear',
  'carMake',
  'carModel',
  'carColor',
  'runGroupId',
  'workerRole',
];

/**
 * Check the check-in sheet and build the PATCH body: only the fields the desk may change.
 * @param {EntryForm} form
 * @returns {{ body: Record<string, unknown>, errors: Record<string, string> }}
 */
export function fromCheckinForm(form) {
  const { body, errors } = fromEntryForm(form, { isNew: false });
  /** @type {Record<string, unknown>} */
  const picked = {};
  for (const key of CHECKIN_KEYS) if (key in body) picked[key] = body[key];
  const { firstName: _f, lastName: _l, ...kept } = errors;
  return { body: picked, errors: kept };
}

/**
 * Entries matching a check-in or tech search: car number first (exact, then starts with), then
 * name. Empty text keeps everything, sorted by car number.
 * @param {readonly Participant[]} items
 * @param {string} text
 * @returns {Participant[]}
 */
export function searchEntries(items, text) {
  const q = text.trim().toLowerCase();
  const sorted = [...items].sort(byCarNumber);
  if (!q) return sorted;
  const exact = sorted.filter((p) => p.carNumber.toLowerCase() === q);
  const starts = sorted.filter(
    (p) => p.carNumber.toLowerCase() !== q && p.carNumber.toLowerCase().startsWith(q),
  );
  const named = sorted.filter(
    (p) =>
      !p.carNumber.toLowerCase().startsWith(q) &&
      `${p.firstName} ${p.lastName}`.toLowerCase().includes(q),
  );
  return [...exact, ...starts, ...named];
}

/**
 * Every incremental message of the `reg` stream. A screen must listen to all of them, even those it
 * ignores, or a message it skipped looks like a gap in `seq` and forces a resync.
 */
export const REG_MESSAGES = [
  EVENTS.REG_UPSERT,
  EVENTS.REG_REMOVE,
  EVENTS.REG_WORKER_UPSERT,
  EVENTS.REG_WORKER_REMOVE,
];
