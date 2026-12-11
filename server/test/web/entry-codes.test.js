// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findByEntryCode, resolveEntryCode, scannedCode } from '../../../web/src/entryCodes.js';

const items = [
  { id: 5, carNumber: '12', entryCode: 'AXT-3-5-ABCDE' },
  { id: 9, carNumber: '7', entryCode: 'AXT-3-9-0000Z' },
];

test('a scan is told apart from a search', () => {
  assert.equal(scannedCode('12'), null);
  assert.equal(scannedCode('Baxter'), null);
  assert.equal(scannedCode('axt'), null);
  assert.equal(scannedCode('AXT-3-5-ABCDE'), 'AXT-3-5-ABCDE');
  assert.equal(
    scannedCode('12AXT-3-5-ABCDE'),
    'AXT-3-5-ABCDE',
    'digits typed before the scan are dropped',
  );
  assert.equal(scannedCode('AXT-3'), 'AXT-3', 'half a code is still a scan');
});

test('a scan finds the entry in this event only', () => {
  assert.deepEqual(findByEntryCode(items, 3, 'AXT-3-5-ABCDE'), { kind: 'found', entry: items[0] });
  assert.deepEqual(findByEntryCode(items, 3, 'axt:3:9:0000z'), { kind: 'found', entry: items[1] });
  assert.deepEqual(findByEntryCode(items, 4, 'AXT-3-5-ABCDE'), { kind: 'other-event' });
  assert.deepEqual(findByEntryCode(items, 3, 'AXT-3-6-ABCDE'), { kind: 'not-registered' });
  assert.deepEqual(
    findByEntryCode(items, 3, 'AXT-3-5-ABCDF'),
    { kind: 'not-registered' },
    'an old label whose entry id was given to someone new',
  );
  assert.deepEqual(findByEntryCode(items, 3, 'AXT-3-5'), { kind: 'unreadable' });
  assert.equal(findByEntryCode(items, 3, '12'), null);
});

test('the Car Queuer asks the server what a scan names', async () => {
  /** @type {string[]} */
  const asked = [];
  /** @param {number} status */
  const failing = (status) => async () => {
    throw Object.assign(new Error('no'), { status });
  };
  const ok = async (/** @type {number} */ _eventId, /** @type {string} */ code) => {
    asked.push(code);
    return { entry: items[0], queuedRunId: 77 };
  };
  assert.deepEqual(await resolveEntryCode(3, 'axt:3:5:abcde', ok), {
    kind: 'found',
    entry: items[0],
    queuedRunId: 77,
  });
  assert.deepEqual(asked, ['AXT-3-5-ABCDE'], 'asks with the code as RM prints it');
  assert.equal(await resolveEntryCode(3, '12', ok), null);
  assert.deepEqual(await resolveEntryCode(4, 'AXT-3-5-ABCDE', ok), { kind: 'other-event' });
  assert.deepEqual(await resolveEntryCode(3, 'AXT-3-5', ok), { kind: 'unreadable' });
  assert.equal(asked.length, 1, 'refused without asking');
  assert.deepEqual(await resolveEntryCode(3, 'AXT-3-5-ABCDE', failing(404)), {
    kind: 'not-registered',
  });
  assert.deepEqual(await resolveEntryCode(3, 'AXT-3-5-ABCDE', failing(409)), {
    kind: 'other-event',
  });
  await assert.rejects(resolveEntryCode(3, 'AXT-3-5-ABCDE', failing(0)), /no/);
});
