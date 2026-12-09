// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditRepo } from '../../../src/db/repos/audit.js';
import { testDb } from '../../helpers/db.js';

test('record stores an entry and listForEvent returns it, oldest first', (t) => {
  let now = 5000;
  const audit = auditRepo(testDb(t, { clock: () => now }));
  const first = audit.record({
    actor: 'timing',
    clubId: 1,
    eventId: 10,
    action: 'run.time.change',
    detail: { runId: 3, fromMs: 45123, toMs: 45023 },
  });
  now = 6000;
  audit.record({ actor: 'system', eventId: 10, action: 'run.rerun' });
  audit.record({ actor: 'system', eventId: 11, action: 'other.event' });

  const { items, total } = audit.listForEvent(10);
  assert.equal(total, 2);
  assert.deepEqual(items, [
    {
      id: first,
      at: 5000,
      actor: 'timing',
      clubId: 1,
      eventId: 10,
      action: 'run.time.change',
      detail: { runId: 3, fromMs: 45123, toMs: 45023 },
    },
    {
      id: first + 1,
      at: 6000,
      actor: 'system',
      clubId: null,
      eventId: 10,
      action: 'run.rerun',
      detail: null,
    },
  ]);
});

test('listForEvent pages with limit and offset', (t) => {
  const audit = auditRepo(testDb(t));
  for (let i = 0; i < 5; i++) audit.record({ eventId: 1, action: `a.${i}` });
  const page = audit.listForEvent(1, { limit: 2, offset: 2 });
  assert.equal(page.total, 5);
  assert.deepEqual(
    page.items.map((e) => e.action),
    ['a.2', 'a.3'],
  );
});
