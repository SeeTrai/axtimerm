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

test('previousDayLine shows the car, class and best, and flags a class group change', async () => {
  const { previousDayLine } = await import('../../../web/src/multiDay.js');
  assert.deepEqual(previousDayLine({ className: 'SS', paxClass: '' }, undefined), {
    text: '',
    changedClass: false,
  });
  assert.deepEqual(
    previousDayLine(
      { className: 'SS', paxClass: '' },
      { carNumber: '17', className: 'SS', paxClass: '', bestMs: 46123 },
    ),
    { text: '#17 · SS · 46.123', changedClass: false },
  );
  assert.deepEqual(
    previousDayLine(
      { className: 'STR', paxClass: '' },
      { carNumber: '17', className: 'SS', paxClass: '', bestMs: 0 },
    ),
    { text: '#17 · SS', changedClass: true },
  );
});

test('linkOptions leaves out entries another entry is linked to', async () => {
  const { linkOptions } = await import('../../../web/src/multiDay.js');
  const previous = [
    { id: 1, carNumber: '10' },
    { id: 2, carNumber: '2' },
    { id: 3, carNumber: '3' },
  ];
  const entries = [
    { id: 20, previousDayParticipantId: 2 },
    { id: 30, previousDayParticipantId: 3 },
  ];
  assert.deepEqual(
    linkOptions(previous, entries, 30).map((p) => p.id),
    [3, 1],
  );
  assert.deepEqual(
    linkOptions(previous, entries, null).map((p) => p.id),
    [1],
  );
});
