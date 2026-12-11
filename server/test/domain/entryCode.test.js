// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatEntryCode, looksLikeEntryCode, parseEntryCode } from '../../src/domain/entryCode.js';

test('an entry code is short ASCII a keyboard-wedge scanner can type', () => {
  assert.equal(formatEntryCode(12, 345), 'AXT-12-345');
  assert.match(formatEntryCode(123456, 9876543), /^[A-Z0-9-]+$/);
});

test('reading a code is lenient about case, spaces and the separator', () => {
  const cases = /** @type {const} */ ([
    ['AXT-12-345', { eventId: 12, participantId: 345 }],
    ['axt-12-345', { eventId: 12, participantId: 345 }],
    ['  AXT-12-345\n', { eventId: 12, participantId: 345 }],
    ['AXT:12:345', { eventId: 12, participantId: 345 }],
    ['AXT_12_345', { eventId: 12, participantId: 345 }],
    ['AXT/12/345', { eventId: 12, participantId: 345 }],
    ['AXT12-345', { eventId: 12, participantId: 345 }],
    ['AXT-12', null],
    ['AXT-12-', null],
    ['AXT-0-5', null],
    ['AXT-5-0', null],
    ['AXT-1-2-3', null],
    ['12', null],
    ['Baxter', null],
    ['XAXT-1-2', null],
    ['AXT-1234567890-1', null],
    [`AXT-1-${'1'.repeat(50)}`, null],
    ['', null],
  ]);
  for (const [text, want] of cases) assert.deepEqual(parseEntryCode(text), want, text);
});

test('a half-typed code still looks like one', () => {
  assert.equal(looksLikeEntryCode('AXT-1'), true);
  assert.equal(looksLikeEntryCode('axt1'), true);
  assert.equal(looksLikeEntryCode('AXT-12-345'), true);
  assert.equal(looksLikeEntryCode('axt'), false, 'could still be a name');
  assert.equal(looksLikeEntryCode('Baxter'), false);
  assert.equal(looksLikeEntryCode('12'), false);
});
