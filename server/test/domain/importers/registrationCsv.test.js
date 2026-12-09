// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  autoMapRegistration,
  findClass,
  planRegistrationImport,
  readRegistrationRow,
} from '../../../src/domain/importers/registrationCsv.js';
import { emptyContact } from '../../../src/domain/members/merge.js';

/** @param {string} name @param {string} [paxClass] */
const cls = (name, paxClass = '') => ({
  name,
  paxClass,
  paxIndexE4: 8570,
  category: '',
  description: '',
  isLadies: false,
  isStock: false,
  isFun: false,
  includeInPoints: true,
});
const CLASSES = [cls('SS'), cls('STR'), cls('SSL', 'SS'), cls('STR', 'X')];

/** @param {Partial<import('../../../src/domain/members/merge.js').MergeableMember>} overrides */
const member = (overrides) => ({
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

const HEADERS = ['First Name', 'Last Name', 'No.', 'Class', 'Paid', 'Car Model', 'Member #'];
const MAPPING = autoMapRegistration(HEADERS);

/**
 * @param {string[][]} rows
 * @param {Partial<Parameters<typeof planRegistrationImport>[2]>} [context]
 */
const plan = (rows, context = {}) =>
  planRegistrationImport(rows, MAPPING, {
    classes: CLASSES,
    members: [],
    entries: [],
    uniquePerClass: false,
    ...context,
  });

test('headers map through rm, AXware and MotorsportReg spellings', () => {
  assert.deepEqual(MAPPING, [
    'firstName',
    'lastName',
    'carNumber',
    'className',
    'paid',
    'carModel',
    'clubMemberNo',
  ]);
  assert.deepEqual(autoMapRegistration(['Car Number', 'Class Paxed', 'Class', 'MSR ID']), [
    'carNumber',
    'className',
    null,
    'msrId',
  ]);
});

test('a row reads paid words and splits a combined car column', () => {
  const { entry, warnings } = readRegistrationRow(
    ['Avery', 'Sample', '12', 'ss', 'Yes', '2019 Testmake Roadster', ''],
    MAPPING,
  );
  assert.equal(entry.paid, true);
  assert.deepEqual(entry.car, {
    year: 2019,
    make: 'Testmake',
    model: 'Roadster',
    color: '',
    description: '',
  });
  assert.deepEqual(warnings, []);
  const odd = readRegistrationRow(['A', 'B', '1', 'SS', 'maybe', '', ''], MAPPING);
  assert.equal(odd.entry.paid, false);
  assert.equal(odd.warnings.length, 1);
  assert.equal(odd.entry.car, null);
});

test('classes match by name, or with the PAX class glued on as rm allowed', () => {
  for (const [text, expected] of /** @type {const} */ ([
    ['ss', 'SS'],
    ['SSL', 'SSL'],
    ['XSTR', 'STR'],
    ['STR-X', 'STR'],
    ['x str', 'STR'],
    ['ZZ', null],
    ['', null],
  ])) {
    const found = findClass(CLASSES, text);
    assert.equal(found?.name ?? null, expected, text);
  }
  assert.equal(findClass(CLASSES, 'XSTR')?.paxClass, 'X');
});

test('rows are skipped with a reason; numbers and drivers are checked against the event and file', () => {
  const { items, counts } = plan(
    [
      ['Avery', 'Sample', '12', 'SS', 'yes', '', ''], // 2: ok
      ['Blake', 'Sample', '12', 'STR', '', '', ''], // 3: number used on line 2
      ['', 'Nofirst', '13', 'SS', '', '', ''], // 4
      ['Casey', 'Sample', '', 'SS', '', '', ''], // 5
      ['Drew', 'Sample', '14', 'ZZ', '', '', ''], // 6
      ['Avery', 'sample', '15', 'SS', '', '', ''], // 7: same driver as 2
      ['Emery', 'Sample', '7', 'SS', '', '', ''], // 8: number taken in the event
      ['Finley', 'Entered', '30', 'SS', '', '', ''], // 9: already registered
    ],
    {
      entries: [
        { memberId: null, carNumber: '7', className: 'STR', firstName: 'Old', lastName: 'Entry' },
        {
          memberId: null,
          carNumber: '8',
          className: 'SS',
          firstName: 'Finley',
          lastName: 'Entered',
        },
      ],
    },
  );
  assert.deepEqual(
    items.map((i) => [i.line, i.action, i.reason]),
    [
      [2, 'register', ''],
      [3, 'skip', 'Car 12 is also on line 2'],
      [4, 'skip', 'No first or last name'],
      [5, 'skip', 'No car number'],
      [6, 'skip', 'ZZ is not a class in this event’s season'],
      [7, 'skip', 'Same driver as line 2'],
      [8, 'skip', 'Car 7 is used by Old Entry'],
      [9, 'skip', 'Already registered'],
    ],
  );
  assert.deepEqual(counts, { register: 1, skip: 7, newMembers: 1 });
});

test('with numbers unique per class, the same number in two classes is fine', () => {
  const { counts } = plan(
    [
      ['Avery', 'Sample', '12', 'SS', '', '', ''],
      ['Blake', 'Sample', '12', 'STR', '', '', ''],
      ['Casey', 'Sample', '12', 'ss', '', '', ''],
    ],
    { uniquePerClass: true },
  );
  assert.equal(counts.register, 2);
});

test('members match by MotorsportReg ID, member number, then a unique name', () => {
  const members = [
    member({ id: 1, clubMemberNo: 'M-1', firstName: 'Rowan', lastName: 'Other' }),
    member({ id: 2, firstName: 'Avery', lastName: 'Sample', cars: [] }),
    member({ id: 3, firstName: 'Twin', lastName: 'Name' }),
    member({ id: 4, firstName: 'Twin', lastName: 'Name' }),
    member({
      id: 5,
      firstName: 'Quinn',
      lastName: 'Driver',
      cars: [{ year: 2019, make: 'Testmake', model: 'Roadster', color: '', description: '' }],
    }),
  ];
  const { items } = plan(
    [
      ['Someone', 'Else', '1', 'SS', '', '', 'M-1'],
      ['avery', 'SAMPLE', '2', 'SS', '', '2020 Testmake Coupe', ''],
      ['Twin', 'Name', '3', 'SS', '', '', ''],
      ['Quinn', 'Driver', '4', 'SS', '', '2019 Testmake Roadster', ''],
      ['New', 'Driver', '5', 'SS', '', '', ''],
    ],
    {
      members,
      entries: [
        { memberId: 5, carNumber: '99', className: 'SS', firstName: 'Quinn', lastName: 'Driver' },
      ],
    },
  );
  assert.deepEqual(
    items.map((i) => [i.action, i.memberId, i.newMember, i.addCar]),
    [
      ['register', 1, false, false],
      ['register', 2, false, true],
      ['skip', null, false, false],
      ['skip', null, false, false],
      ['register', null, true, false],
    ],
  );
  assert.match(items[2].reason, /2 members have this name/);
  assert.equal(items[3].reason, 'Already registered');
});

test('another member’s usual number is a warning, not a skip', () => {
  const members = [
    member({ id: 9, firstName: 'Owner', lastName: 'Ofnumber', dedicatedNumber: '12' }),
  ];
  const { items } = plan([['Avery', 'Sample', '12', 'SS', '', '', '']], { members });
  assert.equal(items[0].action, 'register');
  assert.deepEqual(items[0].warnings, ['Car 12 is Owner Ofnumber’s usual number']);
});

test('a car column is only split when it starts with a year and nothing else holds the year or make', () => {
  /** @param {string[]} headers @param {string[]} cells */
  const carOf = (headers, cells) =>
    readRegistrationRow(cells, autoMapRegistration(headers)).entry.car;
  const car = (/** @type {number | null} */ year, make = '', model = '') => ({
    year,
    make,
    model,
    color: '',
    description: '',
  });
  assert.deepEqual(carOf(['Car Model'], ['Model 3']), car(null, '', 'Model 3'));
  assert.deepEqual(
    carOf(['Car Model'], ['2019 Testmake Roadster']),
    car(2019, 'Testmake', 'Roadster'),
  );
  // Separate columns: the model is taken as written, even with an empty year.
  assert.deepEqual(
    carOf(['Year', 'Make', 'Model'], ['', 'Testmake', '86 GT']),
    car(null, 'Testmake', '86 GT'),
  );
});

test('a shared member number or MotorsportReg ID matches only the member with that name', () => {
  const members = [
    member({ id: 1, clubMemberNo: '42', msrId: 'X9', firstName: 'Avery', lastName: 'Sample' }),
    member({ id: 2, clubMemberNo: '42', msrId: 'X9', firstName: 'Robin', lastName: 'Sample' }),
  ];
  const headers = ['First Name', 'Last Name', 'No.', 'Class', 'Member #', 'MSR ID'];
  const run = (/** @type {string[][]} */ rows) =>
    planRegistrationImport(rows, autoMapRegistration(headers), {
      classes: CLASSES,
      members,
      entries: [],
      uniquePerClass: false,
    }).items;
  const items = run([
    ['Avery', 'Sample', '1', 'SS', '42', ''],
    ['Robin', 'Sample', '2', 'SS', '', 'x9'],
    ['Casey', 'Sample', '3', 'SS', '42', ''],
    ['Casey', 'Sample', '4', 'SS', '', 'X9'],
  ]);
  assert.deepEqual(
    items.map((i) => [i.action, i.memberId]),
    [
      ['register', 1],
      ['register', 2],
      ['skip', null],
      ['skip', null],
    ],
  );
  assert.match(items[2].reason, /2 members have member number 42/);
  assert.match(items[3].reason, /2 members have MotorsportReg ID X9/);
});

test('one new driver twice under one MotorsportReg ID is caught', () => {
  const headers = ['First Name', 'Last Name', 'No.', 'Class', 'MSR ID'];
  const { items } = planRegistrationImport(
    [
      ['Jo', 'Newdriver', '7', 'SS', 'M77'],
      ['Joanne', 'Newdriver', '8', 'STR', 'm77'],
    ],
    autoMapRegistration(headers),
    { classes: CLASSES, members: [], entries: [], uniquePerClass: false },
  );
  assert.deepEqual(
    items.map((i) => i.action),
    ['register', 'skip'],
  );
  assert.equal(items[1].reason, 'Same MotorsportReg ID as line 2');
});

test('a guest entry still counts after the driver became a member', () => {
  const { items } = plan([['Avery', 'Sample', '12', 'SS', '', '', '']], {
    members: [member({ id: 9 })],
    entries: [
      { memberId: null, carNumber: '5', className: 'SS', firstName: 'Avery', lastName: 'Sample' },
    ],
  });
  assert.equal(items[0].action, 'skip');
  assert.equal(items[0].reason, 'Already registered');
});
