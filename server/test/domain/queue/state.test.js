// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { queueAdd, queueRemove } from '../../../src/domain/queue/queue.js';
import { diffState, renumber, tempId } from '../../../src/domain/queue/state.js';
import { aQueueDriver, aQueueRun } from '../../builders.js';

const event = () => ({
  participants: [aQueueDriver(1), aQueueDriver(2), aQueueDriver(3)],
  runs: [
    aQueueRun(11, 1, 1),
    aQueueRun(12, 2, 2, { status: 'Q' }),
    aQueueRun(13, 3, 3, { status: 'Q' }),
  ],
});

test('renumber closes gaps and keeps unchanged runs as the same objects', () => {
  const runs = [aQueueRun(1, 1, 1), aQueueRun(2, 1, 2.5), aQueueRun(3, 1, 7)];
  const out = renumber(runs);
  assert.deepEqual(
    out.map((r) => r.runNumber),
    [1, 2, 3],
  );
  assert.equal(out[0], runs[0]);
});

test('tempId is below every id in use and below 0', () => {
  assert.equal(tempId([]), -1);
  assert.equal(tempId([{ id: 5 }, { id: -2 }]), -3);
});

test('diffState lists the inserts, updates and deletes the service must write', () => {
  const before = event();
  const added = /** @type {any} */ (
    queueAdd(before, { carNumber: '1', session: 1, afterRunId: 0 })
  );
  const diff = diffState(before, added.state);
  assert.deepEqual(
    diff.runs.inserted.map((r) => r.id),
    [added.runId],
  );
  assert.deepEqual(
    diff.runs.updated.map((r) => [r.id, r.runNumber]),
    [
      [12, 3],
      [13, 4],
    ],
  );
  assert.deepEqual(diff.runs.deleted, []);
  assert.deepEqual(diff.participants, { inserted: [], updated: [], deleted: [] });

  const removed = /** @type {any} */ (queueRemove(before, { runId: 12 }));
  const gone = diffState(before, removed.state);
  assert.deepEqual(gone.runs.deleted, [12]);
  assert.deepEqual(
    gone.runs.updated.map((r) => [r.id, r.runNumber]),
    [[13, 2]],
  );
});
