// SPDX-License-Identifier: AGPL-3.0-only

// Conversions between the member form (strings, as typed) and the API body. Kept apart from the
// Vue files so they can be tested with Node.

/** @typedef {import('./api/members.js').Member} Member */
/** @typedef {import('./api/members.js').MemberCar} MemberCar */

/**
 * @typedef {object} CarRow
 * @property {string} year
 * @property {string} make
 * @property {string} model
 * @property {string} color
 * @property {string} description
 */

/**
 * @typedef {object} MemberForm
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} email
 * @property {string} dedicatedNumber
 * @property {string} dedicatedClass
 * @property {string} clubMemberNo
 * @property {boolean} isMember
 * @property {string} membershipExpiresOn '' or YYYY-MM-DD
 * @property {string} region
 * @property {string} msrId
 * @property {import('./api/members.js').MemberContact} contact
 * @property {CarRow[]} cars
 */

/** @returns {import('../../server/src/domain/members/merge.js').MemberAddress} */
export const blankAddress = () => ({
  label: '',
  street: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
});

/** @returns {import('../../server/src/domain/members/merge.js').MemberPhone} */
export const blankPhone = () => ({ label: '', number: '' });

/** @returns {CarRow} */
export const blankCar = () => ({ year: '', make: '', model: '', color: '', description: '' });

/**
 * A member (or nothing, for a new one) as form values.
 * @param {Member | null} [member]
 * @returns {MemberForm}
 */
export function toMemberForm(member) {
  return {
    firstName: member?.firstName ?? '',
    lastName: member?.lastName ?? '',
    email: member?.email ?? '',
    dedicatedNumber: member?.dedicatedNumber ?? '',
    dedicatedClass: member?.dedicatedClass ?? '',
    clubMemberNo: member?.clubMemberNo ?? '',
    isMember: member?.isMember ?? false,
    membershipExpiresOn: member?.membershipExpiresOn ?? '',
    region: member?.region ?? '',
    msrId: member?.msrId ?? '',
    contact: {
      addresses: (member?.contact.addresses ?? []).map((a) => ({ ...a })),
      phones: (member?.contact.phones ?? []).map((p) => ({ ...p })),
      notes: member?.contact.notes ?? '',
    },
    cars: (member?.cars ?? []).map((car) => ({
      year: car.year === null ? '' : String(car.year),
      make: car.make,
      model: car.model,
      color: car.color,
      description: car.description,
    })),
  };
}

/** @param {Record<string, string>} row */
const isBlank = (row) => Object.values(row).every((value) => value.trim() === '');

/**
 * Form values → the API body, plus field errors keyed like the API's (`cars.0.year`) so one error
 * display handles both. Rows left completely empty are dropped, which shifts the API's indexes, so
 * `formFields` maps the API's field errors back to the rows the person sees.
 * @param {MemberForm} form
 * @returns {{ body: object, errors: Record<string, string>, formFields: (fields: Record<string, string>) => Record<string, string> }}
 */
export function fromMemberForm(form) {
  /** @type {Record<string, string>} */
  const errors = {};
  /**
   * Keeps the rows that aren't blank, and remembers each kept row's place in the form.
   * @template {Record<string, string>} T
   * @param {T[]} rows
   * @returns {{ kept: T[], formIndex: number[] }}
   */
  const keep = (rows) => {
    /** @type {number[]} */
    const formIndex = [];
    const kept = rows.filter((row, i) => {
      if (isBlank({ ...row })) return false;
      formIndex.push(i);
      return true;
    });
    return { kept, formIndex };
  };
  const carRows = keep(form.cars);
  const phones = keep(form.contact.phones);
  const addresses = keep(form.contact.addresses);
  const cars = carRows.kept.map((car, i) => {
    const yearText = car.year.trim();
    const year = yearText === '' ? null : Number(yearText);
    if (year !== null && !(/^\d{4}$/.test(yearText) && year >= 1900 && year <= 2100)) {
      // Errors use the row's place in the form, so they point at the row the person sees.
      errors[`cars.${carRows.formIndex[i]}.year`] = 'Enter a year from 1900 to 2100';
    }
    return { ...car, year: year !== null && Number.isInteger(year) ? year : null };
  });
  const body = {
    firstName: form.firstName,
    lastName: form.lastName,
    email: form.email.trim(),
    dedicatedNumber: form.dedicatedNumber,
    dedicatedClass: form.dedicatedClass.trim().toUpperCase(),
    clubMemberNo: form.clubMemberNo,
    isMember: form.isMember,
    membershipExpiresOn: form.membershipExpiresOn === '' ? null : form.membershipExpiresOn,
    region: form.region,
    msrId: form.msrId,
    contact: { addresses: addresses.kept, phones: phones.kept, notes: form.contact.notes },
    cars,
  };
  /** @type {Record<string, number[]>} */
  const maps = {
    cars: carRows.formIndex,
    'contact.phones': phones.formIndex,
    'contact.addresses': addresses.formIndex,
  };
  /** @param {Record<string, string>} fields */
  const formFields = (fields) =>
    Object.fromEntries(
      Object.entries(fields).map(([key, message]) => {
        const match = /^(cars|contact\.phones|contact\.addresses)\.(\d+)(\..*)?$/.exec(key);
        const formIndex = match ? maps[match[1]][Number(match[2])] : undefined;
        return [
          match && formIndex !== undefined ? `${match[1]}.${formIndex}${match[3] ?? ''}` : key,
          message,
        ];
      }),
    );
  return { body, errors, formFields };
}

/**
 * Membership as shown in lists: 'No', 'Yes', 'Yes, until 2027-03-31', or 'Expired 2025-12-31'.
 * @param {{ isMember: boolean, membershipExpiresOn: string | null }} member
 * @param {string} today YYYY-MM-DD
 * @returns {string}
 */
export function membershipText({ isMember, membershipExpiresOn }, today) {
  if (!isMember) return 'No';
  if (!membershipExpiresOn) return 'Yes';
  return membershipExpiresOn < today
    ? `Expired ${membershipExpiresOn}`
    : `Yes, until ${membershipExpiresOn}`;
}

/**
 * One line for a car: '2019 Testmake Roadster (Red)'.
 * @param {MemberCar} car
 * @returns {string}
 */
export function carText(car) {
  const name = [car.year ?? '', car.make, car.model].filter((part) => part !== '').join(' ');
  return car.color ? `${name} (${car.color})` : name;
}

/**
 * One line for an address: '1 Test Lane, Exampleville, EX 00000'.
 * @param {import('../../server/src/domain/members/merge.js').MemberAddress} address
 * @returns {string}
 */
export function addressText(address) {
  const place = [address.region, address.postalCode].filter(Boolean).join(' ');
  return [address.street, address.city, place, address.country].filter(Boolean).join(', ');
}

/**
 * A date as YYYY-MM-DD in the device's own time zone (toISOString would give UTC's date).
 * @param {Date} date
 * @returns {string}
 */
export function localDate(date) {
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
