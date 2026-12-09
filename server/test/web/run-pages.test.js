// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditLabel, filterRuns, pageOffset, resultText } from '../../../web/src/runPages.js';

/** @typedef {import('../../../web/src/runPages.js').ListRun} ListRun */

/** @param {number} id @param {number} participantId @param {number | null} runGroupId @returns {ListRun} */
const run = (id, participantId, runGroupId) => ({
  id,
  participantId,
  runNumber: id,
  driverRunNumber: 1,
  status: 'F',
  rawMs: 45000,
  cones: 0,
  penalty: '',
  totalMs: 45000,
  finishedAt: null,
  runGroupId,
  paxMs: 38565,
  splits: [],
  coneHits: [],
  rankOverall: 1,
  rankClass: 1,
  rankPax: 1,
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
      runGroupId: 7,
    },
  ],
  [
    2,
    {
      id: 2,
      carNumber: '120',
      firstName: 'Blake',
      lastName: 'Moss',
      className: 'STR',
      runGroupId: 8,
    },
  ],
]);
const runs = [run(1, 1, 7), run(2, 2, 8), run(3, 1, 7), run(4, 9, null)];
const ids = (/** @type {ListRun[]} */ list) => list.map((r) => r.id);

test('filterRuns matches number prefixes, names, classes and run groups', () => {
  assert.deepEqual(ids(filterRuns(runs, entries, {})), [1, 2, 3, 4]);
  assert.deepEqual(ids(filterRuns(runs, entries, { text: '12' })), [1, 2, 3]);
  assert.deepEqual(ids(filterRuns(runs, entries, { text: '120' })), [2]);
  assert.deepEqual(ids(filterRuns(runs, entries, { text: ' moss ' })), [2]);
  assert.deepEqual(ids(filterRuns(runs, entries, { text: 'str' })), [2]);
  assert.deepEqual(ids(filterRuns(runs, entries, { runGroupId: 8 })), [2]);
  assert.deepEqual(ids(filterRuns(runs, entries, { className: 'SS' })), [1, 3]);
  assert.deepEqual(ids(filterRuns(runs, entries, { text: 'avery', runGroupId: 8 })), []);
});

test('resultText shows the penalty, else the cones', () => {
  assert.equal(resultText({ penalty: 'dnf', cones: 2 }), 'DNF');
  assert.equal(resultText({ penalty: '', cones: 2 }), '+2');
  assert.equal(resultText({ penalty: '', cones: 0 }), '');
});

test('auditLabel names known actions and keeps unknown ones', () => {
  assert.equal(auditLabel('timing.finishNext'), 'Finish time');
  assert.equal(auditLabel('something.new'), 'something.new');
});

test('pageOffset reads an oldest-first list newest page first', () => {
  assert.equal(pageOffset(250, 100, 0), 150);
  assert.equal(pageOffset(250, 100, 1), 50);
  assert.equal(pageOffset(250, 100, 2), 0);
  assert.equal(pageOffset(30, 100, 0), 0);
});
