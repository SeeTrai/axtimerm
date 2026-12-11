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
  assert.equal(formatEntryCode({ eventId: 12, id: 345, createdAt: 0 }), 'AXT-12-345-000');
  assert.equal(formatEntryCode({ eventId: 12, id: 345, createdAt: 46655 }), 'AXT-12-345-ZZZ');
  const big = formatEntryCode({ eventId: 123456, id: 9876543, createdAt: 1_765_432_100_123 });
  assert.match(big, /^AXT-123456-9876543-[0-9A-Z]{3}$/);
});

test('the check follows when the entry was made', () => {
  assert.equal(entryCheck(36), '010');
  assert.equal(entryCheck(46656), '000', 'wraps around');
  assert.notEqual(entryCheck(1_765_432_100_123), entryCheck(1_765_432_100_124));
});

test('reading a code is lenient about case, spaces and the separator', () => {
  const want = { eventId: 12, participantId: 345, code: 'AXT-12-345-7QK' };
  const cases = /** @type {const} */ ([
    ['AXT-12-345-7QK', want],
    ['axt-12-345-7qk', want],
    ['  AXT-12-345-7QK\n', want],
    ['AXT:12:345:7QK', want],
    ['AXT_12_345_7QK', want],
    ['AXT/12/345/7QK', want],
    ['AXT12-345-7QK', want],
    ['AXT-12-345', null],
    ['AXT-12-345-7Q', null],
    ['AXT-12-345-7QKX', null],
    ['AXT-12', null],
    ['AXT-0-5-000', null],
    ['AXT-5-0-000', null],
    ['12', null],
    ['Baxter', null],
    ['XAXT-1-2-000', null],
    ['AXT-1234567890-1-000', null],
    [`AXT-1-${'1'.repeat(50)}-000`, null],
    ['', null],
  ]);
  for (const [text, expected] of cases) assert.deepEqual(parseEntryCode(text), expected, text);
});

test('a half-typed code still looks like one', () => {
  assert.equal(looksLikeEntryCode('AXT-1'), true);
  assert.equal(looksLikeEntryCode('axt1'), true);
  assert.equal(looksLikeEntryCode('AXT-12-345-7QK'), true);
  assert.equal(looksLikeEntryCode('axt'), false, 'could still be a name');
  assert.equal(looksLikeEntryCode('Baxter'), false);
  assert.equal(looksLikeEntryCode('12'), false);
});
