// SPDX-License-Identifier: AGPL-3.0-only

// Registration import (phase-03 P3.4): map a registration export's columns to entry fields, then
// work out what each row would do (register the driver, or be skipped and why). Pure: the API
// applies the plan.

import { normalizeHeader, readCar } from './memberCsv.js';

/** @typedef {import('../members/merge.js').MergeableMember} MergeableMember */
/** @typedef {import('../members/merge.js').MemberCar} MemberCar */
/** @typedef {import('../classes/validate.js').ClassDef} ClassDef */

/** The columns a file can be mapped to, with the labels the mapping screen shows. */
export const REG_FIELDS = /** @type {const} */ ([
  { id: 'firstName', label: 'First name' },
  { id: 'lastName', label: 'Last name' },
  { id: 'carNumber', label: 'Car number' },
  { id: 'className', label: 'Class' },
  { id: 'paid', label: 'Paid (yes/no)' },
  { id: 'clubMemberNo', label: 'Member number' },
  { id: 'msrId', label: 'MotorsportReg ID' },
  { id: 'carYear', label: 'Car year' },
  { id: 'carMake', label: 'Car make' },
  { id: 'carModel', label: 'Car model' },
  { id: 'carColor', label: 'Car color' },
  { id: 'notes', label: 'Notes' },
]);

/** @typedef {typeof REG_FIELDS[number]['id']} RegField */

/**
 * Header spellings → field, keyed by `normalizeHeader`. Covers the headers rm read (including
 * AXware's 'No.' and 'Class Paxed'), common MotorsportReg export names, and our own names.
 * @type {Record<string, RegField>}
 */
const ALIASES = {
  firstname: 'firstName',
  first: 'firstName',
  lastname: 'lastName',
  last: 'lastName',
  number: 'carNumber',
  no: 'carNumber',
  'no.': 'carNumber',
  'car#': 'carNumber',
  carnumber: 'carNumber',
  carno: 'carNumber',
  class: 'className',
  classpaxed: 'className',
  classname: 'className',
  paid: 'paid',
  'member#': 'clubMemberNo',
  memberno: 'clubMemberNo',
  membernumber: 'clubMemberNo',
  msrid: 'msrId',
  year: 'carYear',
  caryear: 'carYear',
  make: 'carMake',
  carmake: 'carMake',
  model: 'carModel',
  carmodel: 'carModel',
  vehicle: 'carModel',
  car: 'carModel',
  color: 'carColor',
  colour: 'carColor',
  carcolor: 'carColor',
  notes: 'notes',
};

/**
 * Suggest a field for each column; each field is used once.
 * @param {readonly string[]} headers
 * @returns {(RegField | null)[]}
 */
export function autoMapRegistration(headers) {
  const used = new Set();
  return headers.map((header) => {
    const field = ALIASES[normalizeHeader(header)] ?? null;
    if (!field || used.has(field)) return null;
    used.add(field);
    return field;
  });
}

/** Longest value per field: the same limits as the registration API. */
const MAX_LENGTH = /** @type {Record<RegField, number>} */ ({
  firstName: 60,
  lastName: 60,
  carNumber: 10,
  className: 20,
  paid: 10,
  clubMemberNo: 30,
  msrId: 60,
  carYear: 4,
  carMake: 40,
  carModel: 40,
  carColor: 30,
  notes: 500,
});

const TRUE_WORDS = new Set(['yes', 'y', 'true', '1', 'x', 'paid']);
const FALSE_WORDS = new Set(['no', 'n', 'false', '0', '', 'unpaid']);

/**
 * One row's entry.
 * @typedef {object} ImportedEntry
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} carNumber
 * @property {string} className As written in the file.
 * @property {boolean} paid
 * @property {string} clubMemberNo
 * @property {string} msrId
 * @property {MemberCar | null} car
 * @property {string} notes
 */

/**
 * @param {readonly string[]} cells
 * @param {readonly (RegField | null)[]} mapping
 * @returns {{ entry: ImportedEntry, warnings: string[], error: string }}
 */
export function readRegistrationRow(cells, mapping) {
  /** @type {Partial<Record<RegField, string>>} */
  const raw = {};
  let error = '';
  mapping.forEach((field, i) => {
    const value = (cells[i] ?? '').trim();
    if (!field || value === '') return;
    raw[field] = value;
    if (!error && value.length > MAX_LENGTH[field]) {
      const label = REG_FIELDS.find((f) => f.id === field)?.label ?? field;
      error = `${label} is longer than ${MAX_LENGTH[field]} characters`;
    }
  });
  /** @type {string[]} */
  const warnings = [];
  let paid = false;
  if (raw.paid !== undefined) {
    const word = raw.paid.toLowerCase();
    if (TRUE_WORDS.has(word)) paid = true;
    else if (!FALSE_WORDS.has(word))
      warnings.push(`Paid “${raw.paid}” isn’t yes or no, so it’s no`);
  }

  const read = readCar(raw, mapping, warnings);
  /** @type {MemberCar | null} */
  const car = read && { ...read, make: read.make.slice(0, 40), model: read.model.slice(0, 40) };

  return {
    error,
    warnings,
    entry: {
      firstName: raw.firstName ?? '',
      lastName: raw.lastName ?? '',
      carNumber: raw.carNumber ?? '',
      className: raw.className ?? '',
      paid,
      clubMemberNo: raw.clubMemberNo ?? '',
      msrId: raw.msrId ?? '',
      car,
      notes: raw.notes ?? '',
    },
  };
}

/**
 * Find the season class a file means. Exact name first (any case); then, like rm, a name that
 * glues the PAX class to the class ('XSTR', 'STR-X', 'X STR').
 * @template {ClassDef} C
 * @param {readonly C[]} classes
 * @param {string} text
 * @returns {C | null}
 */
export function findClass(classes, text) {
  const wanted = text.trim().toLowerCase();
  if (wanted === '') return null;
  const exact = classes.find((c) => c.name.toLowerCase() === wanted);
  if (exact) return exact;
  const squashed = wanted.replace(/[\s-]+/g, '');
  return (
    classes.find((c) => {
      const pax = c.paxClass.toLowerCase();
      const name = c.name.toLowerCase();
      return pax !== '' && (squashed === pax + name || squashed === name + pax);
    }) ?? null
  );
}

/**
 * An existing entry of the event, as far as the import needs it.
 * @typedef {{ memberId: number | null, carNumber: string, className: string, firstName: string, lastName: string }} ExistingEntry
 */

/**
 * @typedef {object} RegImportItem
 * @property {number} line Line in the file (the header is line 1).
 * @property {'register' | 'skip'} action
 * @property {string} name 'First Last' as read.
 * @property {string} carNumber
 * @property {string} className The season class it matched, or the file's text.
 * @property {number | null} memberId The member it matched.
 * @property {boolean} newMember True when no member matched (one is created if the option is on).
 * @property {boolean} addCar True when the member doesn't have this car yet.
 * @property {string} reason For 'skip': why.
 * @property {string[]} warnings
 * @property {ImportedEntry} entry
 */

/** @param {string} text */
const key = (text) => text.trim().toLowerCase();
/** @param {MemberCar} car */
const carKey = (car) => [car.year ?? '', car.make, car.model].map((p) => key(String(p))).join('|');

/**
 * Work out what each data row does. A row is skipped, with the reason, when it lacks a name,
 * number or class; when the class isn't in the season; when the number is already used in the
 * event or earlier in the file (per class when the event numbers per class); or when the driver
 * is already registered or appears earlier in the file.
 *
 * Rows match a member by MotorsportReg ID, then member number, then first and last name (only
 * when exactly one member has that name, so the import never guesses). A number that is another
 * member's dedicated number is a warning, as at the registration desk (P3.3); rm refused it.
 *
 * @param {readonly (readonly string[])[]} dataRows Rows after the header.
 * @param {readonly (RegField | null)[]} mapping
 * @param {object} context
 * @param {readonly ClassDef[]} context.classes The event's season classes.
 * @param {readonly MergeableMember[]} context.members The club's members.
 * @param {readonly ExistingEntry[]} context.entries The event's entries so far.
 * @param {boolean} context.uniquePerClass Car numbers only need to be unique within a class.
 * @returns {{ items: RegImportItem[], counts: { register: number, skip: number, newMembers: number } }}
 */
export function planRegistrationImport(dataRows, mapping, context) {
  const { classes, members, entries, uniquePerClass } = context;
  // Lists, not single members: MotorsportReg IDs and member numbers aren't unique in the data,
  // and picking one by database order could register the wrong driver and edit their record.
  /** @type {Map<string, MergeableMember[]>} */
  const byMsr = new Map();
  /** @type {Map<string, MergeableMember[]>} */
  const byNumber = new Map();
  /** @type {Map<string, MergeableMember[]>} */
  const byName = new Map();
  /** @param {Map<string, MergeableMember[]>} map @param {string} k @param {MergeableMember} m */
  const add = (map, k, m) => map.set(k, [...(map.get(k) ?? []), m]);
  for (const member of members) {
    if (member.msrId.trim() !== '') add(byMsr, key(member.msrId), member);
    if (member.clubMemberNo.trim() !== '') add(byNumber, key(member.clubMemberNo), member);
    add(byName, `${key(member.firstName)} ${key(member.lastName)}`, member);
  }

  /**
   * The member a row means: by MotorsportReg ID, then member number, then a unique name. When an
   * ID is shared, only the one of those members with the row's name counts; otherwise the row is
   * ambiguous and skipped.
   * @param {ImportedEntry} entry
   * @param {string} nameKey
   * @returns {{ member?: MergeableMember, ambiguous?: string }}
   */
  function matchMember(entry, nameKey) {
    for (const [value, map, label] of /** @type {const} */ ([
      [entry.msrId, byMsr, 'MotorsportReg ID'],
      [entry.clubMemberNo, byNumber, 'member number'],
    ])) {
      const found = value ? (map.get(key(value)) ?? []) : [];
      if (found.length === 1) return { member: found[0] };
      if (found.length > 1) {
        const named = found.filter((m) => `${key(m.firstName)} ${key(m.lastName)}` === nameKey);
        if (named.length === 1) return { member: named[0] };
        return { ambiguous: `${found.length} members have ${label} ${value}; fix them first` };
      }
    }
    const named = byName.get(nameKey) ?? [];
    if (named.length === 1) return { member: named[0] };
    if (named.length > 1)
      return { ambiguous: `${named.length} members have this name; merge them first` };
    return {};
  }

  /** @param {string} number @param {string} className */
  const numberKey = (number, className) =>
    uniquePerClass ? `${key(number)}|${key(className)}` : key(number);
  /** @type {Map<string, string>} number key → who has it */
  const numbers = new Map();
  for (const e of entries) {
    numbers.set(numberKey(e.carNumber, e.className), `${e.firstName} ${e.lastName}`);
  }
  const registered = new Set(entries.flatMap((e) => (e.memberId === null ? [] : [e.memberId])));
  const registeredNames = new Set(
    entries.filter((e) => e.memberId === null).map((e) => `${key(e.firstName)} ${key(e.lastName)}`),
  );
  /** @type {Map<string, number>} driver key → first line */
  const seen = new Map();
  /** @type {Map<string, number>} number key → first line */
  const fileNumbers = new Map();
  /** @type {Map<string, number>} MotorsportReg ID → first line (catches one new driver twice) */
  const fileMsrIds = new Map();
  const counts = { register: 0, skip: 0, newMembers: 0 };

  const items = dataRows.map((cells, index) => {
    const line = index + 2;
    const { entry, warnings, error } = readRegistrationRow(cells, mapping);
    const cls = findClass(classes, entry.className);
    /** @type {RegImportItem} */
    const item = {
      line,
      action: 'skip',
      name: `${entry.firstName} ${entry.lastName}`.trim(),
      carNumber: entry.carNumber,
      className: cls ? cls.name : entry.className,
      memberId: null,
      newMember: false,
      addCar: false,
      reason: '',
      warnings,
      entry,
    };
    const nameKey = `${key(entry.firstName)} ${key(entry.lastName)}`;
    const { member, ambiguous } = matchMember(entry, nameKey);
    const msrKey = key(entry.msrId);
    const driverKey = member ? `id:${member.id}` : `name:${nameKey}`;
    const numKey = cls ? numberKey(entry.carNumber, cls.name) : '';

    if (entry.firstName === '' || entry.lastName === '') item.reason = 'No first or last name';
    else if (entry.carNumber === '') item.reason = 'No car number';
    else if (entry.className === '') item.reason = 'No class';
    else if (error) item.reason = error;
    else if (!cls) item.reason = `${entry.className} is not a class in this event’s season`;
    // A guest entry (no member) also counts when the driver has since become a member.
    else if ((member && registered.has(member.id)) || registeredNames.has(nameKey))
      item.reason = 'Already registered';
    else if (seen.has(driverKey)) item.reason = `Same driver as line ${seen.get(driverKey)}`;
    else if (msrKey !== '' && fileMsrIds.has(msrKey))
      item.reason = `Same MotorsportReg ID as line ${fileMsrIds.get(msrKey)}`;
    else if (ambiguous) item.reason = ambiguous;
    else if (numbers.has(numKey))
      item.reason = `Car ${entry.carNumber} is used by ${numbers.get(numKey)}`;
    else if (fileNumbers.has(numKey))
      item.reason = `Car ${entry.carNumber} is also on line ${fileNumbers.get(numKey)}`;
    else {
      item.action = 'register';
      seen.set(driverKey, line);
      fileNumbers.set(numKey, line);
      // Members are already told apart by id; this is for a new driver listed twice.
      if (msrKey !== '' && !member) fileMsrIds.set(msrKey, line);
      item.memberId = member?.id ?? null;
      item.newMember = !member;
      item.addCar =
        member !== undefined &&
        entry.car !== null &&
        !member.cars.some((car) => carKey(car) === carKey(/** @type {MemberCar} */ (entry.car)));
      const owner = members.find(
        (m) =>
          m.id !== member?.id &&
          key(m.dedicatedNumber) === key(entry.carNumber) &&
          (!uniquePerClass || key(m.dedicatedClass) === key(cls.name)),
      );
      if (owner) {
        warnings.push(
          `Car ${entry.carNumber} is ${owner.firstName} ${owner.lastName}’s usual number`,
        );
      }
      if (item.newMember) counts.newMembers += 1;
    }
    counts[item.action] += 1;
    return item;
  });
  return { items, counts };
}
