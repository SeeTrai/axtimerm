// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toMsrEvents } from '../../../src/integrations/msr/normalize.js';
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
