// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyContact, mergeLimitProblems, planMerge } from '../../../src/domain/members/merge.js';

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

const car = (/** @type {string} */ model, color = 'Red') => ({
  year: 2019,
  make: 'Testmake',
  model,
  color,
  description: '',
});

test('the kept member wins and blanks are filled from the duplicates', () => {
  const keep = member({ id: 1, dedicatedNumber: '42', email: '' });
  const dupA = member({
    id: 2,
    firstName: 'Avry',
    dedicatedNumber: '7',
    email: 'avery@example.test',
    isMember: true,
    membershipExpiresOn: '2026-12-31',
  });
  const dupB = member({ id: 3, region: 'EX', membershipExpiresOn: '2027-06-30' });
  const plan = planMerge(keep, [dupA, dupB]);
  assert.equal(plan.firstName, 'Avery');
  assert.equal(plan.dedicatedNumber, '42');
  assert.equal(plan.email, 'avery@example.test');
  assert.equal(plan.region, 'EX');
  assert.equal(plan.isMember, true);
  assert.equal(plan.membershipExpiresOn, '2027-06-30');
});

test('cars, addresses and phones are combined without repeats; totals add up', () => {
  const address = {
    label: 'Home',
    street: '1 Test Lane',
    city: 'Exampleville',
    region: '',
    postalCode: '00000',
    country: '',
  };
  const keep = member({
    cars: [car('Roadster')],
    contact: { addresses: [address], phones: [{ label: '', number: '555-0100' }], notes: 'A' },
    totalEvents: 3,
    totalRuns: 12,
  });
  const dup = member({
    id: 2,
    cars: [car('roadster'), car('Coupe', 'Blue')],
    contact: {
      addresses: [{ ...address, label: 'Old', street: '1 TEST LANE' }],
      phones: [
        { label: 'Cell', number: '(555) 0100' },
        { label: '', number: '555-0199' },
      ],
      notes: 'B',
    },
    totalEvents: 2,
    totalRuns: 8,
  });
  const before = structuredClone([keep, dup]);
  const plan = planMerge(keep, [dup]);
  assert.deepEqual(
    plan.cars.map((c) => c.model),
    ['Roadster', 'Coupe'],
  );
  assert.equal(plan.contact.addresses.length, 1);
  assert.deepEqual(
    plan.contact.phones.map((p) => p.number),
    ['555-0100', '555-0199'],
  );
  assert.equal(plan.contact.notes, 'A\n\nB');
  assert.equal(plan.totalEvents, 5);
  assert.equal(plan.totalRuns, 20);
  assert.deepEqual([keep, dup], before, 'inputs are not changed');
  plan.cars[0].model = 'changed';
  assert.equal(keep.cars[0].model, 'Roadster', 'the plan does not share objects with inputs');
});

test('mergeLimitProblems lists what goes over the edit limits', () => {
  const plan = (/** @type {number} */ phones, /** @type {number} */ cars, notes = '') => ({
    contact: {
      addresses: [],
      phones: Array.from({ length: phones }, (_, i) => ({ label: '', number: String(i) })),
      notes,
    },
    cars: Array.from({ length: cars }, () => ({
      year: null,
      make: '',
      model: '',
      color: '',
      description: '',
    })),
  });
  assert.deepEqual(mergeLimitProblems(plan(5, 20, 'x'.repeat(2000))), []);
  assert.deepEqual(mergeLimitProblems(plan(6, 21, 'x'.repeat(2001))), [
    '6 phone numbers (at most 5)',
    '21 cars (at most 20)',
    '2001 characters of notes (at most 2000)',
  ]);
});

test('addresses that differ only by region or country are both kept', () => {
  const address = {
    label: '',
    street: '1 Test Lane',
    city: 'Exampleville',
    region: 'EX',
    postalCode: '00000',
    country: 'US',
  };
  const plan = planMerge(member({ contact: { addresses: [address], phones: [], notes: '' } }), [
    member({ contact: { addresses: [{ ...address, country: 'CA' }], phones: [], notes: '' } }),
  ]);
  assert.equal(plan.contact.addresses.length, 2);
});
