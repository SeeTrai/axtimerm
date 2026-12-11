// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findByEntryCode, scannedCode } from '../../../web/src/entryCodes.js';

const items = [
  { id: 5, carNumber: '12' },
  { id: 9, carNumber: '7' },
];

test('a scan is told apart from a search', () => {
  assert.equal(scannedCode('12'), null);
  assert.equal(scannedCode('Baxter'), null);
  assert.equal(scannedCode('axt'), null);
  assert.equal(scannedCode('AXT-3-5'), 'AXT-3-5');
  assert.equal(scannedCode('12AXT-3-5'), 'AXT-3-5', 'digits typed before the scan are dropped');
  assert.equal(scannedCode('AXT-3'), 'AXT-3', 'half a code is still a scan');
});

test('a scan finds the entry in this event only', () => {
  assert.deepEqual(findByEntryCode(items, 3, 'AXT-3-5'), { kind: 'found', entry: items[0] });
  assert.deepEqual(findByEntryCode(items, 3, 'axt:3:9'), { kind: 'found', entry: items[1] });
  assert.deepEqual(findByEntryCode(items, 4, 'AXT-3-5'), { kind: 'other-event' });
  assert.deepEqual(findByEntryCode(items, 3, 'AXT-3-6'), { kind: 'not-registered' });
  assert.deepEqual(findByEntryCode(items, 3, 'AXT-3'), { kind: 'unreadable' });
  assert.equal(findByEntryCode(items, 3, '12'), null);
});
