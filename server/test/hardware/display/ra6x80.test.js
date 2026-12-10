// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodeTime, PAD_BYTE } from '../../../src/hardware/display/ra6x80.js';

// Expected bytes worked out by hand from rm's convertTimeToHexForRA6880Display: 0x80, the digits
// of time.toFixed(3) without the point, last digit first, padded with 30 to 6 places, then CR LF.
const d = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0));
const cases = [
  { name: 'a usual run (5 digits, one pad)', ms: 45123, bytes: [0x80, ...d('32154'), 30, 13, 10] },
  {
    name: 'a run over 100 s (6 digits, no pad)',
    ms: 123456,
    bytes: [0x80, ...d('654321'), 13, 10],
  },
  { name: 'trailing zeros stay', ms: 45100, bytes: [0x80, ...d('00154'), 30, 13, 10] },
  { name: 'zeros after the point stay', ms: 45007, bytes: [0x80, ...d('70054'), 30, 13, 10] },
  {
    name: 'under 10 s (4 digits, two pads)',
    ms: 9876,
    bytes: [0x80, ...d('6789'), 30, 30, 13, 10],
  },
  {
    name: 'under 1 s keeps the leading 0, as rm did',
    ms: 500,
    bytes: [0x80, ...d('0050'), 30, 30, 13, 10],
  },
  { name: 'zero', ms: 0, bytes: [0x80, ...d('0000'), 30, 30, 13, 10] },
  {
    name: '1000 s or more sends 7 digits, as rm did',
    ms: 1234567,
    bytes: [0x80, ...d('7654321'), 13, 10],
  },
];

for (const c of cases) {
  test(`RA6X80 bytes: ${c.name}`, () => {
    assert.deepEqual([...encodeTime(c.ms)], c.bytes);
  });
}

test('the pad byte is the one rm sent (30, not the digit 0)', () => {
  assert.equal(PAD_BYTE, 30);
});

test('anything but whole non-negative ms is refused', () => {
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => encodeTime(bad), RangeError);
  }
});
