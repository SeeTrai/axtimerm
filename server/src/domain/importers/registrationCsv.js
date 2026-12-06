// SPDX-License-Identifier: GPL-3.0-only

// Registration import (phase-03 P3.4): map a registration export's columns to entry fields, then
// work out what each row would do (register the driver, or be skipped and why). Pure: the API
// applies the plan.

import { normalizeHeader, splitCarYear } from './memberCsv.js';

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

  /** @type {MemberCar | null} */
  let car = null;
  if (raw.carYear || raw.carMake || raw.carModel || raw.carColor) {
    let year = null;
    let make = raw.carMake ?? '';
    let model = raw.carModel ?? '';
    if (raw.carYear !== undefined) {
      const parsed = Number(raw.carYear);
      if (Number.isInteger(parsed) && parsed >= 1900 && parsed <= 2100) year = parsed;
      else warnings.push(`Car year “${raw.carYear}” isn’t a year, so it was left out`);
    } else if (model !== '') {
      // One column with the whole car, as AXware writes it: '2019 Testmake Roadster'.
      const split = splitCarYear(model);
      year = split.year;
      model = split.rest;
    }
    if (make === '' && raw.carYear === undefined && /\s/.test(model)) {
      const [first, ...rest] = model.split(/\s+/);
      make = first;
      model = rest.join(' ');
    }
    car = {
      year,
      make: make.slice(0, 40),
      model: model.slice(0, 40),
      color: raw.carColor ?? '',
      description: '',
    };
  }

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
  /** @type {Map<string, MergeableMember>} */
  const byMsr = new Map();
  /** @type {Map<string, MergeableMember>} */
  const byNumber = new Map();
  /** @type {Map<string, MergeableMember[]>} */
  const byName = new Map();
  for (const member of members) {
    if (member.msrId.trim() !== '') byMsr.set(key(member.msrId), member);
    if (member.clubMemberNo.trim() !== '') byNumber.set(key(member.clubMemberNo), member);
    const name = `${key(member.firstName)} ${key(member.lastName)}`;
    byName.set(name, [...(byName.get(name) ?? []), member]);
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
    const nameMatches = byName.get(nameKey) ?? [];
    const member =
      (entry.msrId ? byMsr.get(key(entry.msrId)) : undefined) ??
      (entry.clubMemberNo ? byNumber.get(key(entry.clubMemberNo)) : undefined) ??
      (nameMatches.length === 1 ? nameMatches[0] : undefined);
    const driverKey = member ? `id:${member.id}` : `name:${nameKey}`;
    const numKey = cls ? numberKey(entry.carNumber, cls.name) : '';

    if (entry.firstName === '' || entry.lastName === '') item.reason = 'No first or last name';
    else if (entry.carNumber === '') item.reason = 'No car number';
    else if (entry.className === '') item.reason = 'No class';
    else if (error) item.reason = error;
    else if (!cls) item.reason = `${entry.className} is not a class in this event’s season`;
    else if (member ? registered.has(member.id) : registeredNames.has(nameKey))
      item.reason = 'Already registered';
    else if (seen.has(driverKey)) item.reason = `Same driver as line ${seen.get(driverKey)}`;
    else if (!member && nameMatches.length > 1)
      item.reason = `${nameMatches.length} members have this name; merge them first`;
    else if (numbers.has(numKey))
      item.reason = `Car ${entry.carNumber} is used by ${numbers.get(numKey)}`;
    else if (fileNumbers.has(numKey))
      item.reason = `Car ${entry.carNumber} is also on line ${fileNumbers.get(numKey)}`;
    else {
      item.action = 'register';
      seen.set(driverKey, line);
      fileNumbers.set(numKey, line);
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
