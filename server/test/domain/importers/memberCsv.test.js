// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  autoMap,
  normalizeHeader,
  parseDate,
  planImport,
  readRow,
  rowChanges,
  splitCarYear,
} from '../../../src/domain/importers/memberCsv.js';
import { emptyContact } from '../../../src/domain/members/merge.js';

/** @param {Partial<import('../../../src/domain/members/merge.js').MergeableMember>} overrides */
const existing = (overrides) => ({
  id: 1,
  firstName: 'Avery',
  lastName: 'Sample',
  clubMemberNo: '',
  isMember: false,
  membershipExpiresOn: null,
  dedicatedNumber: '',
  dedicatedClass: '',
  lastClass: '',
  email: '',
  region: '',
  msrId: '',
  contact: emptyContact(),
  cars: [],
  totalEvents: 0,
  totalRuns: 0,
  ...overrides,
});

test('headers map through aliases, ignoring case and spacing; each field once', () => {
  assert.equal(normalizeHeader(' First Name '), 'firstname');
  assert.equal(normalizeHeader('Member #'), 'member#');
  assert.equal(normalizeHeader('E-mail'), 'e-mail');
  assert.deepEqual(
    autoMap([
      'First Name',
      'last_name',
      'No.',
      'Class',
      'Member #',
      'Member',
      'Expires',
      'Car Model',
      'Car Color',
      'Cell',
      'Zip',
      'Paid',
      'Email #1',
      'E-mail',
    ]),
    [
      'firstName',
      'lastName',
      'dedicatedNumber',
      'dedicatedClass',
      'clubMemberNo',
      'isMember',
      'membershipExpiresOn',
      'carModel',
      'carColor',
      'phoneMobile',
      'postalCode',
      null,
      'email',
      null,
    ],
  );
});

test('our own export headers map back to the same fields', () => {
  const header = [
    'First name',
    'Last name',
    'Member #',
    'Member',
    'Expires',
    'Number',
    'Class',
    'Last class',
    'Email',
    'Phone',
    'Street',
    'City',
    'State',
    'Postal code',
    'Country',
    'Region',
    'Car year',
    'Car make',
    'Car model',
    'Car color',
    'Events',
    'Runs',
  ];
  const mapping = autoMap(header);
  assert.equal(mapping.filter((f) => f !== null).length, 20, 'all but Events and Runs');
  assert.deepEqual(mapping.slice(-2), [null, null]);
});

test('dates and car years', () => {
  assert.equal(parseDate('2027-03-31'), '2027-03-31');
  assert.equal(parseDate('3/31/2027'), '2027-03-31');
  assert.equal(parseDate('3/1/27'), '2027-03-01');
  assert.equal(parseDate('2/30/2027'), null);
  assert.equal(parseDate('31/03/2027'), null);
  assert.equal(parseDate('soon'), null);
  assert.deepEqual(splitCarYear('2019 Testmake Roadster'), {
    year: 2019,
    rest: 'Testmake Roadster',
  });
  assert.deepEqual(splitCarYear("'08 Testmake Coupe"), { year: 2008, rest: 'Testmake Coupe' });
  assert.deepEqual(splitCarYear('95 Testmake Hatch'), { year: 1995, rest: 'Testmake Hatch' });
  assert.deepEqual(splitCarYear('Roadster'), { year: null, rest: 'Roadster' });
  assert.deepEqual(splitCarYear('1800 Wagon'), { year: null, rest: '1800 Wagon' });
});

test('readRow reads every kind of field and warns about bad values', () => {
  const mapping = autoMap([
    'First',
    'Last',
    'Class',
    'Member',
    'Expires',
    'Email',
    'Home',
    'Cell',
    'Address',
    'City',
    'State',
    'Zip',
    'Car Model',
    'Car Color',
    'Ignored',
  ]);
  const ok = readRow(
    [
      ' Avery ',
      'Sample',
      'str',
      'Yes',
      '3/31/2027',
      'avery@example.test',
      '555-0100',
      '',
      '1 Test Lane',
      'Exampleville',
      'EX',
      '00000',
      '2019 Testmake Roadster',
      'Red',
      'x',
    ],
    mapping,
  );
  assert.equal(ok.error, '');
  assert.deepEqual(ok.warnings, []);
  assert.equal(ok.member.firstName, 'Avery');
  assert.deepEqual(ok.member.fields, {
    dedicatedClass: 'STR',
    isMember: true,
    membershipExpiresOn: '2027-03-31',
    email: 'avery@example.test',
  });
  assert.deepEqual(ok.member.phones, [{ label: 'Home', number: '555-0100' }]);
  assert.equal(ok.member.address?.region, 'EX');
  assert.deepEqual(ok.member.car, {
    year: 2019,
    make: 'Testmake',
    model: 'Roadster',
    color: 'Red',
    description: '',
  });

  const bad = readRow(['A', 'B', '', 'maybe', 'soon', 'not-an-email'], mapping);
  assert.equal(bad.warnings.length, 3);
  assert.deepEqual(bad.member.fields, {});
  assert.equal(bad.member.address, null);
  assert.equal(bad.member.car, null);

  const tooLong = readRow(['A'.repeat(61), 'B'], mapping);
  assert.equal(tooLong.error, 'First name is longer than 60 characters');

  const yearColumn = readRow(
    ['A', 'B', '2019', 'Roadster'],
    ['firstName', 'lastName', 'carYear', 'carModel'],
  );
  assert.deepEqual(yearColumn.member.car?.year, 2019);
  assert.equal(yearColumn.member.car?.make, '', 'a separate year column leaves the model alone');
});

test('planImport creates, updates and skips, matching by member number then name', () => {
  const mapping = autoMap(['First Name', 'Last Name', 'Member #', 'Email', 'Cell', 'Car Model']);
  const members = [
    existing({ id: 1, firstName: 'Avery', lastName: 'Sample', clubMemberNo: 'M1' }),
    existing({ id: 2, firstName: 'Jo', lastName: 'Smith', email: 'jo@example.test' }),
    existing({ id: 3, firstName: 'Sam', lastName: 'Twin' }),
    existing({ id: 4, firstName: 'sam', lastName: 'twin' }),
    existing({
      id: 5,
      firstName: 'Pat',
      lastName: 'Same',
      contact: { ...emptyContact(), phones: [{ label: '', number: '(555) 0100' }] },
      cars: [{ year: 2019, make: 'Testmake', model: 'Roadster', color: 'Red', description: '' }],
    }),
  ];
  const rows = [
    ['Avry', 'Sampel', 'M1', 'avery@example.test', '', ''],
    ['JO', 'smith', '', 'jo@example.test', '555-0101', ''],
    ['Sam', 'Twin', '', '', '', ''],
    ['New', 'Driver', 'M9', '', '', '2021 Testmake Coupe'],
    ['', 'Nameless', '', '', '', ''],
    ['new', 'driver', '', '', '', ''],
    ['Pat', 'Same', '', '', '555-0100', '2019 Testmake Roadster'],
    ['Avery', 'Other', 'm1', '', '', ''],
  ];
  const before = structuredClone(members);
  const { items, counts } = planImport(rows, mapping, members);
  assert.deepEqual(
    items.map((i) => [i.line, i.action, i.memberId, i.changes.join(' ') || i.reason]),
    [
      [2, 'update', 1, 'email'],
      [3, 'update', 2, 'phone'],
      [4, 'skip', null, '2 members have this name; merge them first'],
      [5, 'create', null, ''],
      [6, 'skip', null, 'No first or last name'],
      [7, 'skip', null, 'Same driver as line 5'],
      [8, 'skip', 5, 'Already up to date'],
      [9, 'skip', 1, 'Same driver as line 2'],
    ],
  );
  assert.deepEqual(counts, { create: 1, update: 2, skip: 5 });
  assert.deepEqual(members, before, 'existing members are not changed');
});

test('rowChanges only adds new phones, addresses and cars, and keeps the limits', () => {
  const member = existing({
    contact: {
      addresses: [],
      phones: Array.from({ length: 5 }, (_, i) => ({ label: '', number: `555-010${i}` })),
      notes: 'keep',
    },
  });
  const { member: row } = readRow(
    ['555-0199', '1 Test Lane', '2019 Testmake Roadster'],
    ['phone', 'street', 'carModel'],
  );
  const { changes, update, warnings } = rowChanges(member, row);
  // A sixth phone doesn't fit: it is reported, not counted as a change that is never saved.
  assert.deepEqual(changes, ['address', 'car']);
  assert.deepEqual(warnings, ['Already has 5 phone numbers, so new ones were left out']);
  assert.equal(update.contact?.phones.length, 5, 'at most five phones');
  assert.equal(update.contact?.notes, 'keep');
  assert.equal(update.contact?.addresses[0].street, '1 Test Lane');
  assert.equal(update.cars?.length, 1);
});

test('rowChanges reports a full address list and car list instead of a change', () => {
  const address = (/** @type {number} */ i) => ({
    label: '',
    street: `${i} Test Lane`,
    city: '',
    region: '',
    postalCode: '',
    country: '',
  });
  const member = existing({
    contact: { addresses: [1, 2, 3, 4, 5].map(address), phones: [], notes: '' },
    cars: Array.from({ length: 20 }, (_, i) => ({
      year: 2000 + i,
      make: 'Testmake',
      model: 'Roadster',
      color: '',
      description: '',
    })),
  });
  const { member: row } = readRow(['9 Test Lane', '2024 Testmake Coupe'], ['street', 'carModel']);
  const { changes, warnings } = rowChanges(member, row);
  assert.deepEqual(changes, []);
  assert.equal(warnings.length, 2);
});

test('readRow keeps one of a repeated phone number', () => {
  const { member } = readRow(['555-0100', '(555) 0100'], ['phoneHome', 'phoneMobile']);
  assert.deepEqual(member.phones, [{ label: 'Home', number: '555-0100' }]);
});

test('readRow only splits a whole-car column when there are no year or make columns', () => {
  const car = (/** @type {string[]} */ cells, /** @type {any[]} */ mapping) =>
    readRow(cells, mapping).member.car;
  assert.deepEqual(car(['Testmake', '86 GT', ''], ['carMake', 'carModel', 'carYear']), {
    year: null,
    make: 'Testmake',
    model: '86 GT',
    color: '',
    description: '',
  });
  assert.deepEqual(car(['Model 3'], ['carModel']), {
    year: null,
    make: '',
    model: 'Model 3',
    color: '',
    description: '',
  });
  assert.deepEqual(car(['2019 Testmake Roadster'], ['carModel']), {
    year: 2019,
    make: 'Testmake',
    model: 'Roadster',
    color: '',
    description: '',
  });
});

test('planImport handles shared member numbers and numbers repeated within the file', () => {
  const members = [
    existing({ id: 1, firstName: 'Avery', lastName: 'Sample', clubMemberNo: '42' }),
    existing({ id: 2, firstName: 'Robin', lastName: 'Sample', clubMemberNo: '42' }),
  ];
  const mapping = /** @type {any} */ (['firstName', 'lastName', 'clubMemberNo', 'email']);
  const { items } = planImport(
    [
      ['Casey', 'Sample', '42', 'casey@example.test'],
      ['Robin', 'Sample', '42', 'robin@example.test'],
      ['Jo', 'Newcomer', '77', ''],
      ['Joe', 'Newcomer', '77', ''],
    ],
    mapping,
    members,
  );
  assert.deepEqual(
    items.map((i) => [i.action, i.memberId, i.reason]),
    [
      ['skip', null, '2 members have member number 42; merge them first'],
      ['update', 2, ''],
      ['create', null, ''],
      ['skip', null, 'Same member number as line 4'],
    ],
  );
});

test('planImport matches by MotorsportReg ID before member number and name (P11.3)', () => {
  const members = [
    existing({ id: 1, firstName: 'Avery', lastName: 'Sample', clubMemberNo: '42', msrId: 'P-1' }),
    existing({ id: 2, firstName: 'Avery', lastName: 'Sample', clubMemberNo: '43' }),
    existing({ id: 3, firstName: 'Robin', lastName: 'Shared', msrId: 'P-9' }),
    existing({ id: 4, firstName: 'Jo', lastName: 'Shared', msrId: 'P-9' }),
    // Same MSR ID and same name twice: still ambiguous, never the first one.
    existing({ id: 5, firstName: 'Twin', lastName: 'Copy', msrId: 'P-7' }),
    existing({ id: 6, firstName: 'twin', lastName: 'COPY', msrId: 'P-7' }),
  ];
  const mapping = /** @type {any} */ (['firstName', 'lastName', 'clubMemberNo', 'msrId', 'email']);
  const { items } = planImport(
    [
      // The name is shared, but the MSR ID decides (any case).
      ['Avery', 'Sample', '', 'p-1', 'avery@example.test'],
      ['Robin', 'Shared', '', 'P-9', 'robin@example.test'],
      ['Casey', 'Shared', '', 'P-9', ''],
      // An MSR ID nobody has yet falls back to the member number.
      ['Avery', 'Sample', '43', 'P-NEW', ''],
      ['Twin', 'Copy', '', 'P-7', 'twin@example.test'],
    ],
    mapping,
    members,
  );
  assert.deepEqual(
    items.map((i) => [i.action, i.memberId, i.reason]),
    [
      ['update', 1, ''],
      ['update', 3, ''],
      ['skip', null, '2 members have MotorsportReg ID P-9; merge them first'],
      ['update', 2, ''],
      ['skip', null, '2 members have MotorsportReg ID P-7; merge them first'],
    ],
  );
});
