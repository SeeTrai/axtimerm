// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isWholeMs } from '../../src/domain/index.js';

test('isWholeMs accepts whole, non-negative milliseconds only', () => {
  const cases = [
    { ms: 0, expected: true },
    { ms: 45123, expected: true },
    { ms: 45.5, expected: false },
    { ms: -1, expected: false },
    { ms: Number.NaN, expected: false },
  ];
  for (const { ms, expected } of cases) {
    assert.equal(isWholeMs(ms), expected, `isWholeMs(${ms})`);
  }
});
