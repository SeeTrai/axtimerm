// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCommand } from '../../../scripts/capture-serial.js';

test('capture-serial reads its arguments', () => {
  assert.deepEqual(parseCommand(['--list']), { list: true });
  assert.deepEqual(parseCommand(['COM3', 'tlink-direct', '--notes', 'ten runs']), {
    list: false,
    port: 'COM3',
    device: 'tlink-direct',
    splits: 0,
    notes: 'ten runs',
    out: 'captures',
  });
  assert.equal(parseCommand(['/dev/ttyUSB0', 'jacircuits-chrono', '--splits', '2']).splits, 2);
  assert.throws(() => parseCommand(['COM3']), /Usage/);
  assert.throws(() => parseCommand(['COM3', 'farmtek']), /Usage/);
  assert.throws(() => parseCommand(['COM3', 'tlink-direct', '--splits', '3']), /splits/);
});
