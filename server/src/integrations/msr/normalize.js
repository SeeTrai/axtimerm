// SPDX-License-Identifier: AGPL-3.0-only

// MotorsportReg answers → RM shapes (phase 11). Pure: no I/O, no clock (callers pass `today`).
// MSR's field names come from its API and from what rm read (lib/msr.js); anything missing or
// of the wrong type becomes an empty value instead of failing the whole list.

/**
 * @typedef {object} MsrEvent
 * @property {string} id MSR's event id.
 * @property {string} name
 * @property {string} start `YYYY-MM-DD`, or '' when MSR gave none.
 * @property {string} end
 * @property {string} venue Venue name and city, as one line.
 * @property {string} type
 * @property {boolean} upcoming Ends today or later, or has no date.
 */

/** @param {unknown} value @returns {string} */
export function text(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** @param {unknown} value @returns {Record<string, unknown>} */
function obj(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : {};
}

/**
 * The date part of an MSR date (`2026-05-17`, `2026-05-17T08:00:00-04:00`).
 * @param {unknown} value
 */
function datePart(value) {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text(value));
  return match ? match[1] : '';
}

/**
 * The organization's events, soonest first from `today`: events that end today or later, in
 * date order, then past ones, newest first. Entries without an id are dropped.
 * @param {readonly unknown[]} raw
 * @param {string} today `YYYY-MM-DD`
 * @returns {MsrEvent[]}
 */
export function toMsrEvents(raw, today) {
  /** @type {MsrEvent[]} */
  const events = [];
  for (const item of raw) {
    const e = obj(item);
    const id = text(e.id);
    if (!id) continue;
    const venue = obj(e.venue);
    const start = datePart(e.start);
    events.push({
      id,
      name: text(e.name) || 'Unnamed event',
      start,
      end: datePart(e.end) || start,
      venue: [text(venue.name), text(venue.city)].filter(Boolean).join(', '),
      type: text(e.type),
      upcoming: true,
    });
  }
  for (const e of events) e.upcoming = e.end === '' || e.end >= today;
  const upcoming = events.filter((e) => e.upcoming);
  const past = events.filter((e) => !e.upcoming);
  // Events without a date go after the dated ones.
  const key = (/** @type {MsrEvent} */ e) => e.start || '9999';
  upcoming.sort((a, b) => key(a).localeCompare(key(b)) || a.name.localeCompare(b.name));
  past.sort((a, b) => b.start.localeCompare(a.start) || a.name.localeCompare(b.name));
  return [...upcoming, ...past];
}

/**
 * One MSR entry in the registration import's terms (P11.2).
 * @typedef {object} MsrEntry
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} carNumber
 * @property {string} className As MSR has it; the import matches it to a season class.
 * @property {string} clubMemberNo
 * @property {string} msrId The driver's MSR profile id.
 * @property {string} carYear
 * @property {string} carMake
 * @property {string} carModel
 * @property {string} carColor
 */

/**
 * Registration statuses that are not a driver coming to the event. rm left out only `Deleted`;
 * a cancelled or waitlisted registration doesn't belong on the grid either.
 */
const NOT_COMING = /^(deleted|cancell?ed|withdrawn|wait ?list(ed)?|no ?show)$/i;

/**
 * The driver's MSR profile id from `memberuri` (`/members/<id>`), or '' when there is none.
 * @param {unknown} uri
 */
export function msrIdOf(uri) {
  const match = /\/members\/([^/?#]+)/.exec(text(uri));
  return match ? decodeURIComponent(match[1]) : '';
}

/**
 * An MSR event's entries: one per assignment (a driver with a car, number and class), skipping
 * those whose assignment or registration (attendee) says cancelled, waitlisted and so on.
 * Attendees are joined in by profile only for their status, as rm did; an assignment with no
 * attendee counts as coming.
 * @param {readonly unknown[]} assignments
 * @param {readonly unknown[]} attendees
 * @returns {{ entries: MsrEntry[], notComing: number }}
 */
export function toMsrEntries(assignments, attendees) {
  /** @type {Map<string, string>} profile id → status */
  const statusOf = new Map();
  for (const item of attendees) {
    const a = obj(item);
    const id = msrIdOf(a.memberuri);
    if (id) statusOf.set(id, text(a.status));
  }
  /** @type {MsrEntry[]} */
  const entries = [];
  let notComing = 0;
  for (const item of assignments) {
    if (!item || typeof item !== 'object') continue;
    const a = obj(item);
    const msrId = msrIdOf(a.memberuri);
    // Either status can say the driver isn't coming: an assignment marked Confirmed whose
    // registration was cancelled must not be imported.
    if (NOT_COMING.test(text(a.status)) || NOT_COMING.test(statusOf.get(msrId) ?? '')) {
      notComing += 1;
      continue;
    }
    entries.push({
      firstName: text(a.firstName),
      lastName: text(a.lastName),
      carNumber: text(a.vehicleNumber) || text(a.number),
      className: text(a.class) || text(a.classShort),
      clubMemberNo: text(a.memberId),
      msrId,
      carYear: text(a.year),
      carMake: text(a.make),
      carModel: text(a.model),
      carColor: text(a.color),
    });
  }
  return { entries, notComing };
}

/** The registration import's column headers for each MsrEntry field (see registrationCsv.js). */
export const ENTRY_COLUMNS = /** @type {const} */ ([
  ['firstName', 'First name'],
  ['lastName', 'Last name'],
  ['carNumber', 'Car number'],
  ['className', 'Class'],
  ['clubMemberNo', 'Member number'],
  ['msrId', 'MSR ID'],
  ['carYear', 'Car year'],
  ['carMake', 'Car make'],
  ['carModel', 'Car model'],
  ['carColor', 'Car color'],
]);

/**
 * The member import's column headers (see memberCsv.js) for each field of an MSR member (P11.3).
 * `region` is MSR's state or province; RM's Region is the club region (`regionOfRecord`).
 */
export const MEMBER_COLUMNS = /** @type {const} */ ([
  ['firstName', 'First name'],
  ['lastName', 'Last name'],
  ['clubMemberNo', 'Member number'],
  ['msrId', 'MSR ID'],
  ['email', 'Email'],
  ['phoneHome', 'Home phone'],
  ['phoneMobile', 'Mobile phone'],
  ['phoneWork', 'Work phone'],
  ['street', 'Street'],
  ['city', 'City'],
  ['state', 'State'],
  ['postalCode', 'Postal code'],
  ['country', 'Country'],
  ['region', 'Region'],
]);

/** @typedef {Record<typeof MEMBER_COLUMNS[number][0], string>} MsrMember */

/**
 * The organization's members as rows for the member import. Field names follow what rm read
 * (`lib/msr.js`); entries without a name are left out.
 * @param {readonly unknown[]} raw
 * @returns {MsrMember[]}
 */
export function toMsrMembers(raw) {
  /** @type {MsrMember[]} */
  const members = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const m = obj(item);
    const firstName = text(m.firstName);
    const lastName = text(m.lastName);
    if (!firstName && !lastName) continue;
    members.push({
      firstName,
      lastName,
      clubMemberNo: text(m.memberId),
      msrId: text(m.id) || msrIdOf(m.memberuri),
      email: text(m.email),
      phoneHome: text(m.phoneNumber) || text(m.phone),
      phoneMobile: text(m.mobileNumber) || text(m.mobile),
      phoneWork: text(m.workNumber),
      street: [text(m.address1), text(m.address2)].filter(Boolean).join(', '),
      city: text(m.city),
      state: text(m.region),
      postalCode: text(m.postalCode) || text(m.zip),
      country: text(m.country),
      region: text(m.regionOfRecord),
    });
  }
  return members;
}
