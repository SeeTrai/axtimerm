// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  filterRawRows,
  nextSort,
  rawRows,
  showCounts,
  showOptions,
  sortRawRows,
  sourceOptions,
} from '../../../web/src/rawTimes.js';

/** @typedef {import('../../../web/src/api/timing.js').TimerEvent} TimerEvent */
/** @param {Partial<TimerEvent>} t @returns {TimerEvent} */
const ev = (t) => ({
  id: 1,
  source: 'hardware',
  kind: 'finish',
  rawMs: null,
  stamp: null,
  runId: null,
  at: 1000,
  ...t,
});

const entries = new Map([
  [
    1,
    {
      id: 1,
      carNumber: '12',
      firstName: 'Avery',
      lastName: 'Lane',
      className: 'SS',
      runGroupId: null,
    },
  ],
  [
    2,
    {
      id: 2,
      carNumber: '2',
      firstName: 'Blake',
      lastName: 'Moss',
      className: 'STR',
      runGroupId: null,
    },
  ],
]);
const runs = new Map([
  [10, { runNumber: 1, participantId: 1 }],
  [11, { runNumber: 2, participantId: 2 }],
]);
const items = [
  ev({ id: 1, kind: 'start', at: 1000 }),
  ev({ id: 2, rawMs: 58712, runId: 10, at: 2000 }),
  ev({ id: 3, kind: 'start', at: 3000 }),
  ev({ id: 4, rawMs: 62345, runId: 11, at: 4000, source: 'manual' }),
  ev({ id: 5, rawMs: 61000, at: 5000 }),
  ev({ id: 6, kind: 'reset_start', source: 'keeper', at: 6000 }),
];
const rows = rawRows(items, runs, entries);
const ids = (/** @type {{ id: number }[]} */ list) => list.map((r) => r.id);

test('rows carry the run number, the driver, the time as shown and whether a finish went nowhere', () => {
  assert.equal(rows[1].runNumber, 1);
  assert.equal(rows[1].entry?.carNumber, '12');
  assert.equal(rows[1].timeText, '58.712');
  assert.equal(rows[3].timeText, '1:02.345');
  assert.equal(rows[3].sourceLabel, 'Manual timer');
  assert.equal(rows[4].unused, true);
  assert.equal(rows[0].unused, false);
  assert.equal(rows[5].group, 'fix');
  assert.equal(rows[5].kindLabel, 'Reset start');
  // A run this page doesn't know (still loading, deleted): no number, no driver.
  const [unknown] = rawRows([ev({ id: 9, rawMs: 1, runId: 99 })], runs, entries);
  assert.equal(unknown.runNumber, null);
  assert.equal(unknown.entry, null);
  assert.equal(unknown.unused, false);
});

test('counts and chips: rare kinds only show when there are some', () => {
  const counts = showCounts(rows);
  assert.deepEqual(counts, { all: 6, finish: 3, unused: 1, start: 2, fix: 1, split: 0 });
  assert.deepEqual(
    showOptions(counts, 'all').map((o) => o.value),
    ['all', 'finish', 'unused', 'start', 'fix'],
  );
  // The chip that is on stays, even at 0.
  assert.ok(showOptions({ ...counts, split: 0 }, 'split').some((o) => o.value === 'split'));
});

test('search matches car number, name, time and "run N"; chips and source narrow it', () => {
  assert.deepEqual(ids(filterRawRows(rows, { text: '12' })), [2]);
  assert.deepEqual(ids(filterRawRows(rows, { text: '#2' })), [4]);
  assert.deepEqual(ids(filterRawRows(rows, { text: 'moss' })), [4]);
  assert.deepEqual(ids(filterRawRows(rows, { text: '58.7' })), [2]);
  assert.deepEqual(ids(filterRawRows(rows, { text: '1:0' })), [4, 5]);
  assert.deepEqual(ids(filterRawRows(rows, { text: 'Run 2' })), [4]);
  assert.deepEqual(ids(filterRawRows(rows, { show: 'unused' })), [5]);
  assert.deepEqual(ids(filterRawRows(rows, { show: 'start' })), [1, 3]);
  assert.deepEqual(ids(filterRawRows(rows, { show: 'fix' })), [6]);
  assert.deepEqual(ids(filterRawRows(rows, { source: 'manual' })), [4]);
  assert.equal(filterRawRows(rows, {}).length, 6);
});

test('sorting: newest first by default, empty values last, car numbers in number order', () => {
  assert.deepEqual(ids(sortRawRows(rows, { key: 'at', dir: 'desc' })), [6, 5, 4, 3, 2, 1]);
  assert.deepEqual(ids(sortRawRows(rows, { key: 'at', dir: 'asc' })), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(ids(sortRawRows(rows, { key: 'time', dir: 'asc' })), [2, 5, 4, 6, 3, 1]);
  assert.deepEqual(ids(sortRawRows(rows, { key: 'time', dir: 'desc' })), [4, 5, 2, 6, 3, 1]);
  assert.deepEqual(ids(sortRawRows(rows, { key: 'car', dir: 'asc' })).slice(0, 2), [4, 2]);
  assert.deepEqual(ids(sortRawRows(rows, { key: 'run', dir: 'desc' })).slice(0, 2), [4, 2]);
  // The input is left alone.
  assert.deepEqual(ids(rows), [1, 2, 3, 4, 5, 6]);
});

test('a header press flips its own column or starts a new one the natural way round', () => {
  assert.deepEqual(nextSort({ key: 'at', dir: 'desc' }, 'at'), { key: 'at', dir: 'asc' });
  assert.deepEqual(nextSort({ key: 'at', dir: 'desc' }, 'time'), { key: 'time', dir: 'asc' });
  assert.deepEqual(nextSort({ key: 'time', dir: 'asc' }, 'at'), { key: 'at', dir: 'desc' });
});

test('the source filter lists only the sources in the list', () => {
  assert.deepEqual(
    sourceOptions(rows).map((o) => o.value),
    ['', 'manual', 'keeper', 'hardware'],
  );
});
