// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  batteryRows,
  INTERFACE_OPTIONS,
  portOptions,
  sizeText,
  speedOf,
  stateLabel,
} from '../../../web/src/hardware.js';
import { DEVICES } from '../../src/hardware/framing.js';

test('the interface picker offers every device the server knows', () => {
  assert.deepEqual(INTERFACE_OPTIONS.map((o) => o.value).filter(Boolean), [...DEVICES]);
});

test('port choices keep a saved port that is unplugged right now', () => {
  assert.deepEqual(portOptions([{ path: 'COM3', manufacturer: 'FTDI' }], 'COM3'), [
    { value: '', label: 'Choose a port' },
    { value: 'COM3', label: 'COM3 (FTDI)' },
  ]);
  assert.deepEqual(
    portOptions([], '/dev/ttyUSB0').map((o) => o.label),
    ['No ports found', '/dev/ttyUSB0 (not found now)'],
  );
});

test('battery rows show the sensors that report, flagging low ones', () => {
  assert.deepEqual(batteryRows(null), []);
  assert.deepEqual(batteryRows({ A: 9, B: 3, C: 0, D: 0, E: 0, F: 0, G: 0, Z: 8 }), [
    { sensor: 'A', level: 9, low: false },
    { sensor: 'B', level: 3, low: true },
    { sensor: 'Z', level: 8, low: false },
  ]);
});

test('states, speeds and sizes in words', () => {
  assert.equal(stateLabel('connected').label, 'Connected');
  assert.equal(stateLabel('reconnecting').tone, 'bad');
  assert.equal(speedOf('instant'), 'instant');
  assert.equal(speedOf('5'), 5);
  assert.equal(speedOf('1'), 1);
  assert.equal(sizeText(500), '500 B');
  assert.equal(sizeText(2048), '2 KB');
  assert.equal(sizeText(5 * 1024 * 1024), '5.0 MB');
});
