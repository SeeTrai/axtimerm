// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  entryCheck,
  formatEntryCode,
  looksLikeEntryCode,
  parseEntryCode,
} from '../../src/domain/entryCode.js';

test('an entry code is short ASCII a keyboard-wedge scanner can type', () => {
  assert.equal(formatEntryCode({ eventId: 12, id: 345, createdAt: 0 }), 'AXT-12-345-00000');
  assert.equal(
    formatEntryCode({ eventId: 12, id: 345, createdAt: 36 ** 5 - 1 }),
    'AXT-12-345-ZZZZZ',
  );
  const big = formatEntryCode({ eventId: 123456, id: 9876543, createdAt: 1_765_432_100_123 });
  assert.match(big, /^AXT-123456-9876543-[0-9A-Z]{5}$/);
});

test('the check follows when the entry was made', () => {
  assert.equal(entryCheck(36), '00010');
  assert.equal(entryCheck(36 ** 5), '00000', 'wraps around after about 16.8 hours');
  // An id given out again within the day always gets another check.
  const made = 1_765_432_100_123;
  for (const later of [1, 46_656, 60_000, 3_600_000, 16 * 3_600_000]) {
    assert.notEqual(entryCheck(made), entryCheck(made + later), `${later} ms later`);
  }
});

test('reading a code is lenient about case, spaces and the separator', () => {
  const want = { eventId: 12, participantId: 345, code: 'AXT-12-345-0A7QK' };
  const cases = /** @type {const} */ ([
    ['AXT-12-345-0A7QK', want],
    ['axt-12-345-0a7qk', want],
    ['  AXT-12-345-0A7QK\n', want],
    ['AXT:12:345:0A7QK', want],
    ['AXT_12_345_0A7QK', want],
    ['AXT/12/345/0A7QK', want],
    ['AXT12-345-0A7QK', want],
    ['AXT-12-345', null],
    ['AXT-12-345-7Q', null],
    ['AXT-12-345-0A7QKX', null],
    ['AXT-12-345-7QK', null],
    ['AXT-12', null],
    ['AXT-0-5-00000', null],
    ['AXT-5-0-00000', null],
    ['12', null],
    ['Baxter', null],
    ['XAXT-1-2-00000', null],
    ['AXT-1234567890-1-00000', null],
    [`AXT-1-${'1'.repeat(50)}-00000`, null],
    ['', null],
  ]);
  for (const [text, expected] of cases) assert.deepEqual(parseEntryCode(text), expected, text);
});

test('a half-typed code still looks like one', () => {
  assert.equal(looksLikeEntryCode('AXT-1'), true);
  assert.equal(looksLikeEntryCode('axt1'), true);
  assert.equal(looksLikeEntryCode('AXT-12-345-0A7QK'), true);
  assert.equal(looksLikeEntryCode('axt'), false, 'could still be a name');
  assert.equal(looksLikeEntryCode('Baxter'), false);
  assert.equal(looksLikeEntryCode('12'), false);
});
