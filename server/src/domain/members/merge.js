// SPDX-License-Identifier: GPL-3.0-only

/**
 * @typedef {object} MemberCar
 * @property {number | null} year
 * @property {string} make
 * @property {string} model
 * @property {string} color
 * @property {string} description
 */

/**
 * @typedef {object} MemberContact
 * @property {MemberAddress[]} addresses
 * @property {MemberPhone[]} phones
 * @property {string} notes
 */

/**
 * @typedef {object} MemberAddress
 * @property {string} label For example 'Home'.
 * @property {string} street
 * @property {string} city
 * @property {string} region State or province.
 * @property {string} postalCode
 * @property {string} country
 */

/** @typedef {{ label: string, number: string }} MemberPhone */

/**
 * The member fields a merge reads and writes.
 * @typedef {object} MergeableMember
 * @property {number} id
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} clubMemberNo
 * @property {boolean} isMember
 * @property {string | null} membershipExpiresOn YYYY-MM-DD
 * @property {string} dedicatedNumber
 * @property {string} dedicatedClass
 * @property {string} lastClass
 * @property {string} email
 * @property {string} region
 * @property {string} msrId
 * @property {MemberContact} contact
 * @property {MemberCar[]} cars
 * @property {number} totalEvents
 * @property {number} totalRuns
 */

const TEXT_FIELDS = /** @type {const} */ ([
  'clubMemberNo',
  'dedicatedNumber',
  'dedicatedClass',
  'lastClass',
  'email',
  'region',
  'msrId',
]);

/** @param {MemberCar} car */
const carKey = (car) =>
  [car.year ?? '', car.make, car.model, car.color]
    .map((part) => String(part).trim().toLowerCase())
    .join('|');

/**
 * Work out the surviving record when duplicate members are merged into `keep` (rm's member merge,
 * which only re-pointed events; this also keeps the duplicates' details instead of losing them).
 *
 * - The kept member's name and non-empty fields win; empty ones are filled from the duplicates in
 *   the order given.
 * - Membership: a member if any record is; the latest expiry date.
 * - Cars: all of them, without repeats (same year, make, model and color, ignoring case).
 * - Contact: addresses and phones combined without repeats; notes joined.
 * - Event and run totals are added up. Phase 7 recalculates them from results.
 *
 * Pure: returns a new object and leaves its inputs alone.
 *
 * @param {MergeableMember} keep
 * @param {readonly MergeableMember[]} duplicates
 * @returns {Omit<MergeableMember, 'id'>}
 */
export function planMerge(keep, duplicates) {
  const all = [keep, ...duplicates];
  /** @type {Record<string, string>} */
  const text = {};
  for (const field of TEXT_FIELDS) {
    text[field] = all.map((m) => m[field]).find((value) => value.trim() !== '') ?? '';
  }

  /** @type {MemberCar[]} */
  const cars = [];
  const seenCars = new Set();
  for (const car of all.flatMap((m) => m.cars)) {
    const key = carKey(car);
    if (seenCars.has(key)) continue;
    seenCars.add(key);
    cars.push({ ...car });
  }

  /**
   * @template T
   * @param {T[]} items
   * @param {(item: T) => string} key
   */
  const unique = (items, key) => {
    const seen = new Set();
    return items.filter((item) => {
      const k = key(item).trim().toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  const expiries = all.map((m) => m.membershipExpiresOn).filter((d) => d !== null);
  return {
    firstName: keep.firstName,
    lastName: keep.lastName,
    clubMemberNo: text.clubMemberNo,
    isMember: all.some((m) => m.isMember),
    // ISO dates sort as text.
    membershipExpiresOn: expiries.length > 0 ? ([...expiries].sort().at(-1) ?? null) : null,
    dedicatedNumber: text.dedicatedNumber,
    dedicatedClass: text.dedicatedClass,
    lastClass: text.lastClass,
    email: text.email,
    region: text.region,
    msrId: text.msrId,
    contact: {
      addresses: unique(
        all.flatMap((m) => m.contact.addresses).map((a) => ({ ...a })),
        (a) => [a.street, a.city, a.postalCode].join('|'),
      ),
      phones: unique(
        all.flatMap((m) => m.contact.phones).map((p) => ({ ...p })),
        (p) => p.number.replace(/\D/g, ''),
      ),
      notes: all
        .map((m) => m.contact.notes.trim())
        .filter((n) => n !== '')
        .join('\n\n'),
    },
    cars,
    totalEvents: all.reduce((sum, m) => sum + m.totalEvents, 0),
    totalRuns: all.reduce((sum, m) => sum + m.totalRuns, 0),
  };
}

/** @returns {MemberContact} */
export function emptyContact() {
  return { addresses: [], phones: [], notes: '' };
}
