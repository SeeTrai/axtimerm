// SPDX-License-Identifier: AGPL-3.0-only

// Member import: map spreadsheet columns to member fields, then work out what each row would do
// (create a member, update one, or be skipped). Pure: the API applies the plan.

import { MEMBER_LIMITS } from '../members/merge.js';

/** @typedef {import('../members/merge.js').MergeableMember} MergeableMember */
/** @typedef {import('../members/merge.js').MemberCar} MemberCar */
/** @typedef {import('../members/merge.js').MemberAddress} MemberAddress */
/** @typedef {import('../members/merge.js').MemberPhone} MemberPhone */

/** The columns a file can be mapped to, with the labels the mapping screen shows. */
export const IMPORT_FIELDS = /** @type {const} */ ([
  { id: 'firstName', label: 'First name' },
  { id: 'lastName', label: 'Last name' },
  { id: 'dedicatedNumber', label: 'Car number' },
  { id: 'dedicatedClass', label: 'Usual class' },
  { id: 'lastClass', label: 'Last class' },
  { id: 'clubMemberNo', label: 'Member number' },
  { id: 'isMember', label: 'Member (yes/no)' },
  { id: 'membershipExpiresOn', label: 'Membership expires' },
  { id: 'email', label: 'Email' },
  { id: 'region', label: 'Region' },
  { id: 'msrId', label: 'MotorsportReg ID' },
  { id: 'phone', label: 'Phone' },
  { id: 'phoneHome', label: 'Home phone' },
  { id: 'phoneWork', label: 'Work phone' },
  { id: 'phoneMobile', label: 'Mobile phone' },
  { id: 'street', label: 'Street' },
  { id: 'city', label: 'City' },
  { id: 'state', label: 'State or province' },
  { id: 'postalCode', label: 'Postal code' },
  { id: 'country', label: 'Country' },
  { id: 'carYear', label: 'Car year' },
  { id: 'carMake', label: 'Car make' },
  { id: 'carModel', label: 'Car model' },
  { id: 'carColor', label: 'Car color' },
]);

/** @typedef {typeof IMPORT_FIELDS[number]['id']} ImportField */

/**
 * Header spellings → field. Keys are normalized by `normalizeHeader`. Includes the headers rm
 * accepted, AXware-style names, and our own export's headers so an export imports back.
 * @type {Record<string, ImportField>}
 */
const ALIASES = {
  firstname: 'firstName',
  first: 'firstName',
  givenname: 'firstName',
  lastname: 'lastName',
  last: 'lastName',
  surname: 'lastName',
  familyname: 'lastName',
  number: 'dedicatedNumber',
  'no.': 'dedicatedNumber',
  no: 'dedicatedNumber',
  'car#': 'dedicatedNumber',
  carnumber: 'dedicatedNumber',
  carno: 'dedicatedNumber',
  class: 'dedicatedClass',
  usualclass: 'dedicatedClass',
  dedicatedclass: 'dedicatedClass',
  lastclass: 'lastClass',
  'member#': 'clubMemberNo',
  memberno: 'clubMemberNo',
  membernumber: 'clubMemberNo',
  memberid: 'clubMemberNo',
  member: 'isMember',
  ismember: 'isMember',
  expires: 'membershipExpiresOn',
  expiration: 'membershipExpiresOn',
  expirationdate: 'membershipExpiresOn',
  membershipexpires: 'membershipExpiresOn',
  email: 'email',
  'e-mail': 'email',
  emailaddress: 'email',
  'email#1': 'email',
  region: 'region',
  msrid: 'msrId',
  phone: 'phone',
  phonenumber: 'phone',
  home: 'phoneHome',
  homephone: 'phoneHome',
  work: 'phoneWork',
  workphone: 'phoneWork',
  cell: 'phoneMobile',
  cellphone: 'phoneMobile',
  mobile: 'phoneMobile',
  mobilephone: 'phoneMobile',
  address: 'street',
  street: 'street',
  streetaddress: 'street',
  city: 'city',
  state: 'state',
  province: 'state',
  zip: 'postalCode',
  zipcode: 'postalCode',
  postalcode: 'postalCode',
  postcode: 'postalCode',
  country: 'country',
  year: 'carYear',
  caryear: 'carYear',
  make: 'carMake',
  carmake: 'carMake',
  model: 'carModel',
  carmodel: 'carModel',
  car: 'carModel',
  color: 'carColor',
  colour: 'carColor',
  carcolor: 'carColor',
  carcolour: 'carColor',
};

/**
 * 'First Name' → 'firstname', 'Member #' → 'member#'. Case, spaces, underscores and hyphens
 * between words don't matter (but 'e-mail' keeps its hyphen).
 * @param {string} header
 * @returns {string}
 */
export function normalizeHeader(header) {
  const lower = header.trim().toLowerCase();
  if (lower === 'e-mail') return lower;
  return lower.replace(/[\s_-]+/g, '');
}

/**
 * Suggest a field for each column. Each field is used once; later columns with the same field
 * are left unmapped.
 * @param {readonly string[]} headers
 * @returns {(ImportField | null)[]}
 */
export function autoMap(headers) {
  const used = new Set();
  return headers.map((header) => {
    const field = ALIASES[normalizeHeader(header)] ?? null;
    if (!field || used.has(field)) return null;
    used.add(field);
    return field;
  });
}

/** Longest value per field, the same limits as the members API. */
const MAX_LENGTH = /** @type {Record<ImportField, number>} */ ({
  firstName: 60,
  lastName: 60,
  dedicatedNumber: 10,
  dedicatedClass: 20,
  lastClass: 20,
  clubMemberNo: 30,
  isMember: 10,
  membershipExpiresOn: 10,
  email: 200,
  region: 60,
  msrId: 60,
  phone: 30,
  phoneHome: 30,
  phoneWork: 30,
  phoneMobile: 30,
  street: 200,
  city: 100,
  state: 60,
  postalCode: 20,
  country: 60,
  carYear: 4,
  carMake: 60,
  carModel: 60,
  carColor: 40,
});

const TRUE_WORDS = new Set(['yes', 'y', 'true', '1', 'x', 'member']);
const FALSE_WORDS = new Set(['no', 'n', 'false', '0', '']);

/**
 * '2027-03-31', '3/31/2027' or '3/31/27' (US order, as rm's users had) → '2027-03-31'.
 * @param {string} text
 * @returns {string | null} Null when it isn't a real date.
 */
export function parseDate(text) {
  const value = text.trim();
  let year;
  let month;
  let day;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(value);
  if (iso) {
    [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (us) {
    [month, day, year] = [Number(us[1]), Number(us[2]), Number(us[3])];
    if (us[3].length === 2) year += 2000;
  } else {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * The car from a row's mapped values, or null when the row has none. Shared by the member and
 * registration importers so both read a car column the same way.
 * @param {{ carYear?: string, carMake?: string, carModel?: string, carColor?: string }} raw
 *   Trimmed, non-empty cell values by field.
 * @param {readonly (string | null)[]} mapping Which field each column holds.
 * @param {string[]} warnings Added to when the year isn't a year.
 * @returns {MemberCar | null}
 */
export function readCar(raw, mapping, warnings) {
  if (!(raw.carYear || raw.carMake || raw.carModel || raw.carColor)) return null;
  let year = null;
  let make = raw.carMake ?? '';
  let model = raw.carModel ?? '';
  if (raw.carYear !== undefined) {
    const parsed = Number(raw.carYear);
    if (Number.isInteger(parsed) && parsed >= 1900 && parsed <= 2100) year = parsed;
    else warnings.push(`Car year “${raw.carYear}” isn’t a year, so it was left out`);
  } else if (model !== '' && !mapping.includes('carYear') && !mapping.includes('carMake')) {
    // One column with the whole car, as in AXware's "Car Model": '2019 Testmake Roadster'. Only
    // when the file has no year or make column, and the make is only split off after a year, so
    // a model like 'Model 3' stays whole.
    const split = splitCarYear(model);
    if (split.year !== null && /\s/.test(split.rest)) {
      const [first, ...rest] = split.rest.split(/\s+/);
      year = split.year;
      make = first;
      model = rest.join(' ');
    } else if (split.year !== null) {
      year = split.year;
      model = split.rest;
    }
  }
  return { year, make, model, color: raw.carColor ?? '', description: '' };
}

/**
 * Split a combined car column such as '2019 Testmake Roadster' or "'08 Testmake Coupe" into year
 * and the rest. Two-digit years follow rm's rule: above 40 is 19xx, otherwise 20xx.
 * @param {string} text
 * @returns {{ year: number | null, rest: string }}
 */
export function splitCarYear(text) {
  const match = /^'?(\d{2}|\d{4})\s+(.+)$/.exec(text.trim());
  if (!match) return { year: null, rest: text.trim() };
  let year = Number(match[1]);
  if (match[1].length === 2) year += year > 40 ? 1900 : 2000;
  if (year < 1900 || year > 2100) return { year: null, rest: text.trim() };
  return { year, rest: match[2] };
}

/**
 * The member details in one row.
 * @typedef {object} ImportedMember
 * @property {string} firstName
 * @property {string} lastName
 * @property {Partial<Pick<MergeableMember, 'dedicatedNumber' | 'dedicatedClass' | 'lastClass' | 'clubMemberNo' | 'isMember' | 'membershipExpiresOn' | 'email' | 'region' | 'msrId'>>} fields
 *   Only the fields the row fills in.
 * @property {MemberPhone[]} phones
 * @property {MemberAddress | null} address
 * @property {MemberCar | null} car
 */

/**
 * Read one row with a mapping. `error` is set when the row can't be imported as it is.
 * @param {readonly string[]} cells
 * @param {readonly (ImportField | null)[]} mapping
 * @returns {{ member: ImportedMember, warnings: string[], error: string }}
 */
export function readRow(cells, mapping) {
  /** @type {Partial<Record<ImportField, string>>} */
  const raw = {};
  let error = '';
  mapping.forEach((field, i) => {
    const value = (cells[i] ?? '').trim();
    if (!field || value === '') return;
    raw[field] = value;
    if (!error && value.length > MAX_LENGTH[field]) {
      const label = IMPORT_FIELDS.find((f) => f.id === field)?.label ?? field;
      error = `${label} is longer than ${MAX_LENGTH[field]} characters`;
    }
  });
  /** @type {string[]} */
  const warnings = [];
  /** @type {ImportedMember['fields']} */
  const fields = {};
  for (const key of /** @type {const} */ ([
    'dedicatedNumber',
    'clubMemberNo',
    'email',
    'region',
    'msrId',
  ])) {
    if (raw[key] !== undefined) fields[key] = raw[key];
  }
  if (raw.dedicatedClass !== undefined) fields.dedicatedClass = raw.dedicatedClass.toUpperCase();
  if (raw.lastClass !== undefined) fields.lastClass = raw.lastClass.toUpperCase();
  if (raw.isMember !== undefined) {
    const word = raw.isMember.toLowerCase();
    if (TRUE_WORDS.has(word)) fields.isMember = true;
    else if (FALSE_WORDS.has(word)) fields.isMember = false;
    else warnings.push(`Member “${raw.isMember}” isn’t yes or no, so it was left out`);
  }
  if (raw.membershipExpiresOn !== undefined) {
    const date = parseDate(raw.membershipExpiresOn);
    if (date) fields.membershipExpiresOn = date;
    else warnings.push(`Expiry “${raw.membershipExpiresOn}” isn’t a date, so it was left out`);
  }
  if (fields.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) {
    warnings.push(`Email “${fields.email}” doesn’t look right, so it was left out`);
    delete fields.email;
  }

  /** @type {MemberPhone[]} */
  const phones = [];
  for (const [key, label] of /** @type {const} */ ([
    ['phone', ''],
    ['phoneHome', 'Home'],
    ['phoneWork', 'Work'],
    ['phoneMobile', 'Mobile'],
  ])) {
    const number = raw[key];
    // The same number in two columns (however it's written) is one phone.
    if (number !== undefined && !phones.some((p) => phoneKey(p.number) === phoneKey(number))) {
      phones.push({ label, number });
    }
  }

  const hasAddress = ['street', 'city', 'state', 'postalCode', 'country'].some(
    (key) => raw[/** @type {ImportField} */ (key)] !== undefined,
  );
  const address = hasAddress
    ? {
        label: 'Home',
        street: raw.street ?? '',
        city: raw.city ?? '',
        region: raw.state ?? '',
        postalCode: raw.postalCode ?? '',
        country: raw.country ?? '',
      }
    : null;

  const car = readCar(raw, mapping, warnings);

  return {
    error,
    member: {
      firstName: raw.firstName ?? '',
      lastName: raw.lastName ?? '',
      fields,
      phones,
      address,
      car,
    },
    warnings,
  };
}

/**
 * @typedef {object} ImportItem
 * @property {number} line Line in the file (the header is line 1).
 * @property {'create' | 'update' | 'skip'} action
 * @property {string} name 'First Last' as read.
 * @property {number | null} memberId The member updated, for 'update'.
 * @property {string[]} changes For 'update': what changes ('email', 'car', …).
 * @property {string} reason For 'skip': why.
 * @property {string[]} warnings Values that were left out.
 * @property {ImportedMember} member
 */

/** @param {string} text */
const key = (text) => text.trim().toLowerCase();
/** @param {MemberCar} car */
const carKey = (car) => [car.year ?? '', car.make, car.model].map((p) => key(String(p))).join('|');
/** @param {string} number */
const phoneKey = (number) => number.replace(/\D/g, '') || key(number);
/** @param {MemberAddress} a */
const addressKey = (a) => [a.street, a.city, a.region, a.postalCode, a.country].map(key).join('|');

/**
 * What would change if this row were applied to an existing member, as the member's new values.
 * @param {MergeableMember} existing
 * @param {ImportedMember} row
 * @returns {{ changes: string[], update: Partial<MergeableMember>, warnings: string[] }}
 */
export function rowChanges(existing, row) {
  /** @type {string[]} */
  const changes = [];
  /** @type {Partial<MergeableMember>} */
  const update = {};
  for (const [field, value] of Object.entries(row.fields)) {
    const name = /** @type {keyof ImportedMember['fields']} */ (field);
    if (existing[name] !== value) {
      changes.push(field);
      /** @type {any} */ (update)[name] = value;
    }
  }
  /** @type {string[]} */
  const warnings = [];
  const phones = existing.contact.phones.map((p) => phoneKey(p.number));
  const incomingPhones = row.phones.filter((p) => !phones.includes(phoneKey(p.number)));
  // Only what fits within the member limits counts as a change; the rest is reported, so a
  // re-import doesn't keep promising an update it can't save.
  const newPhones = incomingPhones.slice(0, Math.max(0, MEMBER_LIMITS.phones - phones.length));
  if (newPhones.length < incomingPhones.length) {
    warnings.push(`Already has ${MEMBER_LIMITS.phones} phone numbers, so new ones were left out`);
  }
  const addresses = existing.contact.addresses.map(addressKey);
  let newAddress = row.address && !addresses.includes(addressKey(row.address)) ? row.address : null;
  if (newAddress && addresses.length >= MEMBER_LIMITS.addresses) {
    warnings.push(`Already has ${MEMBER_LIMITS.addresses} addresses, so the address was left out`);
    newAddress = null;
  }
  if (newPhones.length > 0 || newAddress) {
    if (newPhones.length > 0) changes.push('phone');
    if (newAddress) changes.push('address');
    update.contact = {
      ...existing.contact,
      phones: [...existing.contact.phones, ...newPhones],
      addresses: newAddress
        ? [...existing.contact.addresses, newAddress]
        : existing.contact.addresses,
    };
  }
  const car = row.car;
  if (car && !existing.cars.some((c) => carKey(c) === carKey(car))) {
    if (existing.cars.length >= MEMBER_LIMITS.cars) {
      warnings.push(`Already has ${MEMBER_LIMITS.cars} cars, so the car was left out`);
    } else {
      changes.push('car');
      update.cars = [...existing.cars, car];
    }
  }
  return { changes, update, warnings };
}

/**
 * Work out what each data row does. Rows match an existing member by MotorsportReg ID first
 * (when the file has one; phase-11 P11.3), then by member number, then by first and last name
 * (ignoring case). A name shared by several members is skipped, so the
 * import never guesses; merge them first. Two rows for the same driver: the second is skipped.
 *
 * @param {readonly (readonly string[])[]} dataRows Rows after the header.
 * @param {readonly (ImportField | null)[]} mapping
 * @param {readonly MergeableMember[]} existing The club's members.
 * @returns {{ items: ImportItem[], counts: { create: number, update: number, skip: number } }}
 */
export function planImport(dataRows, mapping, existing) {
  // Member numbers aren't unique in the database, so keep every member with each number.
  /** @type {Map<string, MergeableMember[]>} */
  const byNumber = new Map();
  /** @type {Map<string, MergeableMember[]>} */
  const byName = new Map();
  /** @type {Map<string, MergeableMember[]>} */
  const byMsr = new Map();
  for (const member of existing) {
    if (member.msrId.trim() !== '') {
      const id = key(member.msrId);
      byMsr.set(id, [...(byMsr.get(id) ?? []), member]);
    }
    if (member.clubMemberNo.trim() !== '') {
      const number = key(member.clubMemberNo);
      byNumber.set(number, [...(byNumber.get(number) ?? []), member]);
    }
    const name = `${key(member.firstName)} ${key(member.lastName)}`;
    byName.set(name, [...(byName.get(name) ?? []), member]);
  }
  /** @type {Map<string, number>} line that first used a member id, new name or member number */
  const seen = new Map();
  const counts = { create: 0, update: 0, skip: 0 };

  const items = dataRows.map((cells, index) => {
    const line = index + 2;
    const { member, warnings, error } = readRow(cells, mapping);
    const name = `${member.firstName} ${member.lastName}`.trim();
    /** @type {ImportItem} */
    const item = {
      line,
      action: 'skip',
      name,
      memberId: null,
      changes: [],
      reason: '',
      warnings,
      member,
    };
    if (member.firstName === '' || member.lastName === '') {
      item.reason = 'No first or last name';
    } else if (error) {
      item.reason = error;
    } else {
      const number = member.fields.clubMemberNo;
      const numberKey = number !== undefined ? `number:${key(number)}` : null;
      const nameKey = `${key(member.firstName)} ${key(member.lastName)}`;
      const nameMatches = byName.get(nameKey) ?? [];
      const numberMatches = number !== undefined ? (byNumber.get(key(number)) ?? []) : [];
      // A number shared by several members only identifies one of them if the name agrees.
      const numberMatch =
        numberMatches.length === 1
          ? numberMatches[0]
          : numberMatches.find((m) => `${key(m.firstName)} ${key(m.lastName)}` === nameKey);
      const msrId = member.fields.msrId;
      const msrMatches = msrId ? (byMsr.get(key(msrId)) ?? []) : [];
      // A shared MSR ID only identifies a member when exactly one of them has the row's name.
      const msrNamed = msrMatches.filter(
        (m) => `${key(m.firstName)} ${key(m.lastName)}` === nameKey,
      );
      const msrMatch =
        msrMatches.length === 1 ? msrMatches[0] : msrNamed.length === 1 ? msrNamed[0] : undefined;
      const match =
        msrMatch ??
        (msrMatches.length > 1
          ? undefined
          : (numberMatch ??
            (numberMatches.length > 1
              ? undefined
              : nameMatches.length === 1
                ? nameMatches[0]
                : undefined)));
      const seenKey = match ? `id:${match.id}` : `name:${key(name)}`;
      const firstLine = seen.get(seenKey) ?? (numberKey ? seen.get(numberKey) : undefined);
      item.memberId = match ? match.id : null;
      const reserve = () => {
        seen.set(seenKey, line);
        if (numberKey) seen.set(numberKey, line);
      };
      if (firstLine !== undefined) {
        item.reason =
          seen.get(seenKey) !== undefined
            ? `Same driver as line ${firstLine}`
            : `Same member number as line ${firstLine}`;
      } else if (!match && msrMatches.length > 1) {
        item.reason = `${msrMatches.length} members have MotorsportReg ID ${msrId}; merge them first`;
      } else if (!match && numberMatches.length > 1) {
        item.reason = `${numberMatches.length} members have member number ${number}; merge them first`;
      } else if (!match && nameMatches.length > 1) {
        item.reason = `${nameMatches.length} members have this name; merge them first`;
      } else if (match) {
        reserve();
        const result = rowChanges(match, member);
        item.warnings.push(...result.warnings);
        if (result.changes.length === 0) item.reason = 'Already up to date';
        else Object.assign(item, { action: 'update', changes: result.changes });
      } else {
        reserve();
        item.action = 'create';
      }
    }
    counts[item.action] += 1;
    return item;
  });
  return { items, counts };
}
