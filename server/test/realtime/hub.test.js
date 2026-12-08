// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHub } from '../../src/realtime/hub.js';

test('invalidate moves every seq on, published or not, so rejoining clients get a snapshot', () => {
  const hub = createHub({ clock: () => 1000 });
  hub.publish(1, 'queue', 'queue:changed', {});
  const queue = hub.currentSeq(1, 'queue');
  const quiet = hub.currentSeq(2, 'runs');
  hub.invalidate();
  assert.notEqual(hub.currentSeq(1, 'queue'), queue);
  assert.notEqual(hub.currentSeq(2, 'runs'), quiet);
  // Numbers keep growing.
  assert.ok(hub.currentSeq(1, 'queue') > queue);
  assert.equal(hub.publish(1, 'queue', 'queue:changed', {}), hub.currentSeq(1, 'queue'));
});
