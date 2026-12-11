// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  batteryRows,
  DISPLAY_OPTIONS,
  INTERFACE_OPTIONS,
  portOptions,
  sizeText,
  speedOf,
  stateLabel,
  timerBadge,
} from '../../../web/src/hardware.js';
import { DEVICES } from '../../src/hardware/framing.js';
import { DISPLAYS } from '../../src/hardware/manager.js';

test('the interface picker offers every device the server knows', () => {
  assert.deepEqual(INTERFACE_OPTIONS.map((o) => o.value).filter(Boolean), [...DEVICES]);
});

test('the scoreboard picker offers every scoreboard the server knows', () => {
  assert.deepEqual(
    DISPLAY_OPTIONS.map((o) => o.value),
    [...DISPLAYS],
  );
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

test('the Time Keeper timer badge leads with unreadable data, then a low TLink battery', () => {
  const base = { state: 'connected', battery: null, garbled: false };
  assert.equal(timerBadge(/** @type {any} */ ({ ...base, state: 'disabled' })), null);
  assert.deepEqual(timerBadge(/** @type {any} */ (base)), { label: 'Connected', tone: 'ok' });
  assert.deepEqual(
    timerBadge(/** @type {any} */ ({ ...base, battery: { A: 9, B: 2, C: 3, Z: 8 } })),
    { label: 'Connected, battery B low (2)', tone: 'warn' },
  );
  assert.deepEqual(timerBadge(/** @type {any} */ ({ ...base, battery: { A: 9, B: 5 } })), {
    label: 'Connected',
    tone: 'ok',
  });
  assert.deepEqual(timerBadge(/** @type {any} */ ({ ...base, garbled: true, battery: { A: 1 } })), {
    label: 'unreadable data',
    tone: 'bad',
  });
  assert.equal(
    timerBadge(/** @type {any} */ ({ ...base, state: 'reconnecting', battery: { A: 1 } }))?.tone,
    'bad',
  );
});

test('the state in plain words, and the setup steps until the timer works', async () => {
  const { setupSteps, stateHelp } = await import('../../../web/src/hardware.js');
  /** @type {import('../../../web/src/hardware.js').HardwareStatus} */
  const status = {
    settings: { enabled: false, port: '', interface: '', recordRaw: true, display: '' },
    state: 'disabled',
    error: null,
    battery: null,
    onCourse: 0,
    replay: null,
    log: [],
  };
  assert.match(stateHelp(status, null), /off/);
  assert.match(stateHelp({ ...status, state: 'connected' }, { name: 'Event 8' }), /Event 8/);
  assert.match(stateHelp({ ...status, state: 'connected' }, null), /no event is live/);
  for (const state of /** @type {const} */ ([
    'stopped',
    'connecting',
    'reconnecting',
    'replaying',
    'error',
  ])) {
    assert.ok(stateHelp({ ...status, state }, null).length > 0, state);
  }
  assert.deepEqual(
    setupSteps(status, null).map((s) => s.done),
    [false, false, false, false],
  );
  const going = {
    ...status,
    state: /** @type {const} */ ('connected'),
    settings: {
      ...status.settings,
      enabled: true,
      port: 'COM3',
      interface: /** @type {const} */ ('tlink-direct'),
    },
  };
  const steps = setupSteps(going, { name: 'Event 8' });
  assert.ok(steps.every((s) => s.done));
  assert.equal(steps[2].detail, 'COM3');
  assert.equal(steps[1].detail, 'RA TLink, direct to Z');
});
