// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  changedClass,
  matchPreviousDay,
  planCarryOver,
} from '../../../src/domain/multiDay/entries.js';

/** @param {number} id @param {Partial<import('../../../src/domain/multiDay/entries.js').CarryEntry>} [o] */
const entry = (id, o = {}) => ({
  id,
  memberId: null,
  firstName: 'Sam',
  lastName: 'Driver',
  carNumber: '11',
  isPlaceholder: false,
  previousDayParticipantId: null,
  className: 'SS',
  paxClass: '',
  ...o,
});

test('matchPreviousDay: member first, then name and number, only when exactly one fits', () => {
  const none = new Set();
  const day1 = [
    entry(1, { memberId: 7, carNumber: '11' }),
    entry(2, { memberId: 7, carNumber: '111' }),
    entry(3, { firstName: 'Alex', lastName: 'Racer', carNumber: '22' }),
    entry(4, { memberId: 9, firstName: 'Pat', carNumber: '33' }),
    entry(5, { firstName: 'Unknown', lastName: 'Driver', carNumber: '99', isPlaceholder: true }),
  ];
  /** @type {[string, ReturnType<typeof entry>, number | null][]} */
  const cases = [
    [
      'same member, one entry',
      entry(10, { memberId: 9, firstName: 'Patricia', carNumber: '4' }),
      4,
    ],
    ['member with two cars: the number picks', entry(10, { memberId: 7, carNumber: '111' }), 2],
    ['member with two cars, new number', entry(10, { memberId: 7, carNumber: '5' }), null],
    [
      'no member: name and number, any case and spaces',
      entry(10, { firstName: ' alex ', lastName: 'RACER', carNumber: '22' }),
      3,
    ],
    [
      'no member: a new number is a new driver',
      entry(10, { firstName: 'Alex', lastName: 'Racer', carNumber: '23' }),
      null,
    ],
    [
      'a member not there falls back to the name',
      entry(10, { memberId: 50, firstName: 'Alex', lastName: 'Racer', carNumber: '22' }),
      3,
    ],
    [
      'placeholders never match',
      entry(10, { firstName: 'Unknown', lastName: 'Driver', carNumber: '99' }),
      null,
    ],
    ['a placeholder never links', entry(10, { memberId: 9, isPlaceholder: true }), null],
  ];
  for (const [name, e, want] of cases) {
    assert.equal(matchPreviousDay(e, day1, none), want, String(name));
  }
  assert.equal(matchPreviousDay(entry(10, { memberId: 9 }), day1, new Set([4])), null, 'taken');
  // Two cars: once car 11 is linked, another number is still no match (not the other car).
  assert.equal(
    matchPreviousDay(entry(10, { memberId: 7, carNumber: '999' }), day1, new Set([1])),
    null,
    'a member’s other car is not a match by elimination',
  );
  assert.equal(
    matchPreviousDay(entry(10, { memberId: 7, carNumber: '111' }), day1, new Set([1])),
    2,
    'the number still picks the free car',
  );
  // The member and number say who it is even after a name correction.
  assert.equal(
    matchPreviousDay(
      entry(10, { memberId: 7, firstName: 'Corrected', carNumber: '111' }),
      day1,
      none,
    ),
    2,
  );
});

test('planCarryOver links who is already here and copies the rest, once', () => {
  const day1 = [
    entry(1, { memberId: 1, carNumber: '1' }),
    entry(2, { memberId: 2, carNumber: '2' }),
    entry(3, { memberId: 3, carNumber: '3' }),
    entry(4, { carNumber: '4', isPlaceholder: true }),
  ];
  const day2 = [
    entry(20, { memberId: 2, carNumber: '2' }),
    entry(30, { memberId: 3, carNumber: '3', previousDayParticipantId: 3 }),
    entry(40, { memberId: 40, firstName: 'New', carNumber: '40' }),
  ];
  const plan = planCarryOver(day1, day2);
  assert.deepEqual(plan.link, [{ id: 20, previousId: 2 }]);
  assert.deepEqual(
    plan.create.map((p) => p.id),
    [1],
  );
  // Carried again after that: nothing left to do.
  const after = [
    ...day2.map((e) => (e.id === 20 ? { ...e, previousDayParticipantId: 2 } : e)),
    entry(50, { memberId: 1, carNumber: '1', previousDayParticipantId: 1 }),
  ];
  assert.deepEqual(planCarryOver(day1, after), { link: [], create: [] });
});

test('changedClass compares class groups: a PAX class holds classes together', () => {
  assert.equal(
    changedClass({ className: 'SS', paxClass: '' }, { className: 'SS', paxClass: '' }),
    false,
  );
  assert.equal(
    changedClass({ className: 'STR', paxClass: '' }, { className: 'SS', paxClass: '' }),
    true,
  );
  assert.equal(
    changedClass({ className: 'L-SS', paxClass: 'L' }, { className: 'L-STR', paxClass: 'L' }),
    false,
  );
  assert.equal(
    changedClass({ className: 'ST:L', paxClass: '' }, { className: 'STL', paxClass: '' }),
    false,
  );
});
