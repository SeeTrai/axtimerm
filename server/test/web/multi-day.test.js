// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkCandidates, nextDate, nextDayDefaults } from '../../../web/src/multiDay.js';

test('nextDate moves one calendar day', () => {
  assert.equal(nextDate('2026-05-02'), '2026-05-03');
  assert.equal(nextDate('2026-12-31'), '2027-01-01');
});

test('Add next day starts from the event, or from its multi-day event', () => {
  assert.deepEqual(nextDayDefaults({ name: 'Spring Doubleheader', date: '2026-05-02' }, null), {
    multiDayName: 'Spring Doubleheader',
    name: 'Spring Doubleheader Day 2',
    date: '2026-05-03',
  });
  assert.deepEqual(
    nextDayDefaults({ name: 'Sunday', date: '2026-05-03' }, { name: 'Weekend', days: [{}, {}] }),
    { multiDayName: 'Weekend', name: 'Weekend Day 3', date: '2026-05-04' },
  );
});

test('an event can follow earlier events of its season that end a multi-day event or are none', () => {
  const ev = (id, date, extra = {}) => ({
    id,
    seasonId: 1,
    date,
    multiDayId: null,
    dayNumber: 0,
    ...extra,
  });
  const me = ev(1, '2026-06-07');
  const events = [
    me,
    ev(2, '2026-06-06'),
    ev(3, '2026-06-07'),
    ev(4, '2026-06-08'),
    ev(5, '2026-05-01', { seasonId: 2 }),
    ev(6, '2026-05-02', { multiDayId: 9, dayNumber: 1 }),
    ev(7, '2026-05-03', { multiDayId: 9, dayNumber: 2 }),
    ev(8, '2026-04-01'),
  ];
  assert.deepEqual(
    linkCandidates(me, events).map((e) => e.id),
    [2, 7, 8],
  );
});
