// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoMap } from '../../../src/domain/importers/memberCsv.js';
import { autoMapRegistration } from '../../../src/domain/importers/registrationCsv.js';
import {
  ENTRY_COLUMNS,
  MEMBER_COLUMNS,
  msrIdOf,
  toMsrEntries,
  toMsrEvents,
  toMsrMembers,
} from '../../../src/integrations/msr/normalize.js';
import { msrFixture } from '../../helpers/fakeMsr.js';

test('events: upcoming soonest first, then past newest first, without id-less entries', () => {
  const events = toMsrEvents(msrFixture('calendar.json').response.events, '2027-01-10');
  assert.deepEqual(
    events.map((e) => [e.id.slice(-1), e.start, e.end]),
    [
      ['1', '2027-04-18', '2027-04-18'],
      ['2', '2027-05-16', '2027-05-16'],
      ['0', '2026-10-11', '2026-10-11'],
    ],
  );
  assert.deepEqual(events[0], {
    id: 'E0000000-0000-0000-0000000000000001',
    name: 'Test Region Autocross #1',
    start: '2027-04-18',
    end: '2027-04-18',
    venue: 'Test Airfield, Springfield',
    type: 'Autocross',
    upcoming: true,
  });
  assert.equal(events[2].upcoming, false);
});

test('events: an event ending today is still upcoming; odd values become empty', () => {
  const events = toMsrEvents(
    [
      { id: 'past', name: 'Past', start: '2027-01-09' },
      { id: 'today', name: 'Today', start: '2027-01-09', end: '2027-01-10' },
      { id: 42, name: null, start: 'soon', venue: 'not an object' },
      'not an object',
      null,
    ],
    '2027-01-10',
  );
  assert.deepEqual(
    events.map((e) => [e.id, e.name, e.start, e.venue]),
    [
      ['today', 'Today', '2027-01-09', ''],
      ['42', 'Unnamed event', '', ''],
      ['past', 'Past', '2027-01-09', ''],
    ],
  );
});

test('entries: one per assignment, cancelled ones left out, profile id from memberuri', () => {
  const { entries, notComing } = toMsrEntries(
    msrFixture('assignments.json').response.assignments,
    msrFixture('attendees.json').response.attendees,
  );
  assert.equal(notComing, 1);
  assert.deepEqual(
    entries.map((e) => `${e.carNumber} ${e.className} ${e.firstName}`),
    ['12 STR Testa', '7 XSTR Sample', '99 Unknown Class Newby'],
  );
  assert.deepEqual(entries[0], {
    firstName: 'Testa',
    lastName: 'Driverson',
    carNumber: '12',
    className: 'STR',
    clubMemberNo: '1001',
    msrId: 'P0000000-0000-0000-0000000000000001',
    carYear: '2019',
    carMake: 'Testmake',
    carModel: 'Roadster',
    carColor: 'Red',
  });
});

test('entries: odd values and statuses on the assignment itself', () => {
  const { entries, notComing } = toMsrEntries(
    [
      { firstName: 'A', lastName: 'B', number: 5, classShort: 'SS', status: 'Waitlisted' },
      { firstName: 'C', lastName: 'D', number: 6, classShort: 'SS', memberuri: 42 },
      // Confirmed on the assignment, but the registration was cancelled.
      { firstName: 'E', lastName: 'F', status: 'Confirmed', memberuri: '/members/gone' },
      null,
    ],
    [
      'nope',
      { memberuri: '/members/x', status: 'Deleted' },
      { memberuri: '/members/gone', status: 'Cancelled' },
    ],
  );
  assert.equal(notComing, 2);
  assert.deepEqual(
    entries.map((e) => [e.firstName, e.carNumber, e.className, e.msrId]),
    [['C', '6', 'SS', '']],
  );
  assert.equal(msrIdOf('/members/a%20b?x=1'), 'a b');
  assert.equal(msrIdOf(undefined), '');
});

test('members: MSR fields to the member import columns, which map back by header', () => {
  const members = toMsrMembers(msrFixture('members.json').response.members);
  assert.equal(members.length, 2, 'an entry with no name is left out');
  assert.deepEqual(members[0], {
    firstName: 'Testa',
    lastName: 'Driverson',
    clubMemberNo: '1001',
    msrId: 'P0000000-0000-0000-0000000000000001',
    email: 'testa@example.test',
    phoneHome: '555-0101',
    phoneMobile: '555-0102',
    phoneWork: '',
    street: '1 Test Street, Apt 2',
    city: 'Springfield',
    state: 'ST',
    postalCode: '00001',
    country: 'US',
    region: 'Test Region',
  });
  // Every header lands on the field of the same name in the member import.
  assert.deepEqual(
    autoMap(MEMBER_COLUMNS.map(([, header]) => header)),
    MEMBER_COLUMNS.map(([field]) => field),
  );
});

test('entries: every header lands on its field in the registration import', () => {
  assert.deepEqual(
    autoMapRegistration(ENTRY_COLUMNS.map(([, header]) => header)),
    ENTRY_COLUMNS.map(([field]) => field),
  );
});
