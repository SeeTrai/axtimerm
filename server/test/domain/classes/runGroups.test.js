// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planApplyClassRunGroups, runGroupCounts } from '../../../src/domain/classes/runGroups.js';

const entries = [
  { id: 1, className: 'SS', runGroupId: null },
  { id: 2, className: 'SS', runGroupId: 10 },
  { id: 3, className: 'STR', runGroupId: 11 },
  { id: 4, className: 'FUN', runGroupId: 12 },
];

test('applying moves only entries of assigned classes that are in another group', () => {
  const assignments = [
    { className: 'ss', runGroupId: 10 },
    { className: 'STR', runGroupId: 10 },
  ];
  assert.deepEqual(planApplyClassRunGroups(entries, assignments), [
    { id: 1, runGroupId: 10 },
    { id: 3, runGroupId: 10 },
  ]);
  // FUN has no assignment, so its driver keeps the group set by hand (rm cleared it).
  assert.deepEqual(planApplyClassRunGroups(entries, []), []);
  const before = structuredClone(entries);
  planApplyClassRunGroups(entries, assignments);
  assert.deepEqual(entries, before, 'inputs are not changed');
});

test('counts per class and per run group', () => {
  assert.deepEqual(runGroupCounts(entries), {
    byClass: { SS: 2, STR: 1, FUN: 1 },
    byGroup: { none: 1, 10: 1, 11: 1, 12: 1 },
  });
  assert.deepEqual(runGroupCounts([]), { byClass: {}, byGroup: {} });
});
