// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  atStartLine,
  clockText,
  courseCars,
  placeText,
  recentFinishes,
  runningMs,
  splitsText,
  totalText,
  withDrivers,
} from '../../../web/src/displays.js';
import { formatMs } from '../../../web/src/timeKeeper.js';

/** @param {number} id */
const item = (id) => ({
  id,
  participantId: id * 10,
  driverRunNumber: 1,
  cones: 0,
  penalty: /** @type {const} */ (''),
  driver: {
    carNumber: String(id),
    firstName: 'F',
    lastName: 'L',
    className: 'SS',
    runGroupId: null,
  },
});

test('courseCars pairs each start with the queued run in order', () => {
  const queue = [item(1), item(2), item(3)];
  const starts = [
    { id: 7, at: 1000, stamp: null },
    { id: 8, at: 2000, stamp: null },
  ];
  const cars = courseCars(queue, starts);
  assert.deepEqual(
    cars.map((c) => [c.item?.id, c.start.id]),
    [
      [1, 7],
      [2, 8],
    ],
  );
});

test('courseCars: a start with no queued run left has no driver', () => {
  const cars = courseCars(
    [item(1)],
    [
      { id: 1, at: 0, stamp: null },
      { id: 2, at: 0, stamp: null },
    ],
  );
  assert.equal(cars[1].item, null);
});

test('atStartLine lists the queued runs after the ones on course', () => {
  const queue = [1, 2, 3, 4, 5, 6, 7].map(item);
  assert.deepEqual(
    atStartLine(queue, 2, 3).map((q) => q.id),
    [3, 4, 5],
  );
  assert.deepEqual(atStartLine(queue, 7), []);
});

test('runningMs counts on the server clock and is never negative', () => {
  const start = { at: 10_000, stamp: null };
  assert.equal(runningMs(start, 15_000, 0), 5_000);
  assert.equal(runningMs(start, 14_000, 1_000), 5_000);
  assert.equal(runningMs(start, 9_000, 0), 0);
});

test('clockText shows tenths, minutes past 60 s', () => {
  const cases = [
    [0, '0.0'],
    [45_199, '45.1'],
    [59_999, '59.9'],
    [60_000, '1:00.0'],
    [62_350, '1:02.3'],
    [605_000, '10:05.0'],
  ];
  for (const [ms, text] of cases) assert.equal(clockText(/** @type {number} */ (ms)), text);
});

test('recentFinishes keeps finished runs, newest first, up to count', () => {
  const runs = [
    { id: 1, status: 'F' },
    { id: 2, status: 'Q' },
    { id: 3, status: 'F' },
    { id: 4, status: 'F' },
  ];
  assert.deepEqual(
    recentFinishes(runs, 2).map((r) => r.id),
    [1, 3],
  );
});

test('splitsText joins splits, empty without', () => {
  assert.equal(splitsText([21_000, 33_512], formatMs), '21.000 · 33.512');
  assert.equal(splitsText([], formatMs), '');
  assert.equal(splitsText(null, formatMs), '');
});

test('withDrivers looks up each run’s driver', () => {
  const drivers = new Map([[10, { id: 10 }]]);
  const out = withDrivers(
    [
      { id: 1, participantId: 10 },
      { id: 2, participantId: 99 },
    ],
    drivers,
  );
  assert.deepEqual(out[0].driver, { id: 10 });
  assert.equal(out[1].driver, null);
});

test('placeText is empty for penalties and unranked runs', () => {
  const ss = { className: 'SS', paxClass: '' };
  assert.equal(placeText({ penalty: '', rankClass: 2 }, ss), 'P2 in SS');
  // A class with a PAX class is placed within it.
  assert.equal(
    placeText({ penalty: '', rankClass: 2 }, { className: 'SS', paxClass: 'PRO' }),
    'P2 in PRO',
  );
  assert.equal(
    placeText({ penalty: '', rankClass: 1 }, { className: 'ST:L', paxClass: '' }),
    'P1 in STL',
  );
  assert.equal(placeText({ penalty: '', rankClass: 1 }, null), 'P1 in class');
  assert.equal(placeText({ penalty: 'dnf', rankClass: 2 }, ss), '');
  assert.equal(placeText({ penalty: '', rankClass: 0 }, ss), '');
});

test('totalText shows the server total for runs with cones, never for penalties', () => {
  // The server's total, whatever the cone penalty is now (3 s here).
  assert.equal(totalText({ totalMs: 48_123, cones: 1, penalty: '' }, formatMs), '48.123');
  assert.equal(totalText({ totalMs: 45_123, cones: 0, penalty: '' }, formatMs), '');
  assert.equal(totalText({ totalMs: 49_123, cones: 2, penalty: 'off' }, formatMs), '');
  assert.equal(totalText({ totalMs: 0, cones: 2, penalty: '' }, formatMs), '');
});
