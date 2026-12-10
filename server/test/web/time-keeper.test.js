// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  countedRunsOf,
  editBody,
  editKeyAction,
  formatMs,
  parseTime,
  quickFix,
  removeRuns,
  resultChange,
  upsertRuns,
} from '../../../web/src/timeKeeper.js';

/** @typedef {import('../../../web/src/timeKeeper.js').RunItem} RunItem */

/**
 * @param {number} id
 * @param {number} finishedAt
 * @param {Partial<RunItem>} [fields]
 * @returns {RunItem}
 */
const run = (id, finishedAt, fields = {}) => ({
  id,
  participantId: 1,
  runNumber: id,
  driverRunNumber: 1,
  status: 'F',
  rawMs: 45000,
  cones: 0,
  penalty: '',
  totalMs: 45000,
  finishedAt,
  ...fields,
});

test('parseTime reads seconds or minutes as exact milliseconds', async (t) => {
  /** @type {[string, number | null][]} */
  const cases = [
    ['45.123', 45123],
    ['45.1', 45100],
    ['45.12', 45120],
    ['45', 45000],
    ['45.', 45000],
    [' 45.123 ', 45123],
    ['1:02.5', 62500],
    ['0.001', 1],
    ['10:00', 600000],
    ['10:00.001', null],
    ['1:60', null],
    ['45.1234', null],
    ['0', null],
    ['', null],
    ['abc', null],
    ['-4', null],
    ['4,5', null],
  ];
  for (const [text, expected] of cases) {
    await t.test(JSON.stringify(text), () => assert.equal(parseTime(text), expected));
  }
});

test('formatMs shows three decimals, and minutes past a minute', () => {
  assert.equal(formatMs(45123), '45.123');
  assert.equal(formatMs(45000), '45.000');
  assert.equal(formatMs(5), '0.005');
  assert.equal(formatMs(62500), '1:02.500');
  for (const ms of [1, 45123, 62500, 600000]) assert.equal(parseTime(formatMs(ms)), ms);
});

test('upsertRuns and removeRuns keep the list newest first', () => {
  const list = [run(2, 200), run(1, 100)];
  const changed = upsertRuns(list, [run(1, 100, { cones: 2 }), run(3, 300)]);
  assert.deepEqual(
    changed.map((r) => [r.id, r.cones]),
    [
      [3, 0],
      [2, 0],
      [1, 2],
    ],
  );
  assert.equal(list.length, 2, 'the old list is unchanged');
  // A run finished out of turn sorts by when it finished.
  assert.deepEqual(
    upsertRuns(changed, [run(9, 150)]).map((r) => r.id),
    [3, 2, 9, 1],
  );
  assert.deepEqual(
    removeRuns(changed, [2]).map((r) => r.id),
    [3, 1],
  );
});

test('editKeyAction: letters are commands, modifiers pass through', () => {
  assert.deepEqual(editKeyAction({ key: 'c' }), { type: 'cone', delta: 1 });
  assert.deepEqual(editKeyAction({ key: 'C', shiftKey: true }), { type: 'cone', delta: -1 });
  assert.deepEqual(editKeyAction({ key: 'd' }), { type: 'penalty', penalty: 'dnf' });
  assert.deepEqual(editKeyAction({ key: 'o' }), { type: 'penalty', penalty: 'off' });
  assert.deepEqual(editKeyAction({ key: 'r' }), { type: 'penalty', penalty: 'rerun' });
  assert.deepEqual(editKeyAction({ key: 'n' }), { type: 'penalty', penalty: '' });
  assert.deepEqual(editKeyAction({ key: 'Enter' }), { type: 'save' });
  assert.equal(editKeyAction({ key: 'c', ctrlKey: true }), null);
  assert.equal(editKeyAction({ key: '4' }), null, 'digits go to the time box');
  assert.equal(editKeyAction({ key: '.' }), null);
});

test('editBody sends only what changed, and needs a time or penalty for a queued car', () => {
  const finished = {
    status: /** @type {const} */ ('F'),
    rawMs: 45000,
    cones: 1,
    penalty: /** @type {const} */ (''),
  };
  assert.deepEqual(editBody(finished, { time: '45.000', cones: 2, penalty: '' }), {
    ok: true,
    body: { cones: 2 },
  });
  assert.deepEqual(editBody(finished, { time: '44.5', cones: 1, penalty: 'dnf' }), {
    ok: true,
    body: { rawMs: 44500, penalty: 'dnf' },
  });
  assert.equal(editBody(finished, { time: '45', cones: 1, penalty: '' }).ok, false);
  assert.equal(editBody(finished, { time: '4x', cones: 1, penalty: '' }).ok, false);

  const queued = {
    status: /** @type {const} */ ('Q'),
    rawMs: 0,
    cones: 0,
    penalty: /** @type {const} */ (''),
  };
  assert.equal(editBody(queued, { time: '', cones: 1, penalty: '' }).ok, false);
  assert.deepEqual(editBody(queued, { time: '', cones: 0, penalty: 'dnf' }), {
    ok: true,
    body: { penalty: 'dnf' },
  });
  // A queued car that already has a DNF and cones (called in before the finish).
  const called = {
    status: /** @type {const} */ ('Q'),
    rawMs: 0,
    cones: 2,
    penalty: /** @type {const} */ ('dnf'),
  };
  assert.deepEqual(editBody(called, { time: '', cones: 2, penalty: 'dnf' }), {
    ok: true,
    body: { penalty: 'dnf' },
  });
  assert.deepEqual(editBody(called, { time: '', cones: 3, penalty: '' }).ok, false);
  assert.deepEqual(editBody(called, { time: '47', cones: 1, penalty: '' }), {
    ok: true,
    body: { rawMs: 47000, cones: 1, penalty: '' },
  });
  assert.deepEqual(editBody(queued, { time: '50.25', cones: 0, penalty: '' }), {
    ok: true,
    body: { rawMs: 50250 },
  });
});

test('countedRunsOf keeps the count of a driver whose update did not carry it', () => {
  const init = countedRunsOf(new Map(), [
    { id: 1, countedRuns: 2 },
    { id: 2, countedRuns: 3 },
  ]);
  const next = countedRunsOf(init, [{ id: 1, countedRuns: 3 }, { id: 2 }, { id: 9 }]);
  assert.deepEqual(
    [...next],
    [
      [1, 3],
      [2, 3],
      [9, 0],
    ],
  );
  assert.equal(init.get(1), 2, 'input untouched');
});

test('quickFix: a cone more or less, and DNF or rerun that a second press takes back off', () => {
  const run = { cones: 1, penalty: /** @type {const} */ ('') };
  assert.deepEqual(quickFix(run, 'coneUp'), { delta: 1 });
  assert.deepEqual(quickFix(run, 'coneDown'), { delta: -1 });
  assert.equal(quickFix({ cones: 0, penalty: '' }, 'coneDown'), null);
  assert.equal(quickFix({ cones: 99, penalty: '' }, 'coneUp'), null);
  assert.deepEqual(quickFix(run, 'dnf'), { penalty: 'dnf' });
  assert.deepEqual(quickFix({ cones: 0, penalty: 'dnf' }, 'dnf'), { penalty: '' });
  assert.deepEqual(quickFix({ cones: 0, penalty: 'dnf' }, 'rerun'), { penalty: 'rerun' });
  assert.deepEqual(quickFix({ cones: 0, penalty: 'rerun' }, 'rerun'), { penalty: '' });
  assert.deepEqual(quickFix(run, 'off'), { penalty: 'off' });
  assert.deepEqual(quickFix({ cones: 0, penalty: 'off' }, 'off'), { penalty: '' });
});

test('resultChange: says what changed and undoes back to the result before', () => {
  assert.deepEqual(resultChange({ runNumber: 7, penalty: '' }, 'dnf'), {
    message: 'Run 7: DNF',
    undo: { penalty: '' },
  });
  assert.deepEqual(resultChange({ runNumber: 7, penalty: 'rerun' }, ''), {
    message: 'Run 7: Rerun taken off',
    undo: { penalty: 'rerun' },
  });
  assert.deepEqual(resultChange({ runNumber: 7, penalty: 'dnf' }, 'rerun'), {
    message: 'Run 7: Rerun',
    undo: { penalty: 'dnf' },
  });
});
