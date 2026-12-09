// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listPorts, loadSerialport, openErrorHelp } from '../../src/hardware/ports.js';

test('serialport loads, and listing ports never throws', async () => {
  const lib = await loadSerialport();
  assert.equal(lib.ok, true, 'error' in lib ? lib.error : '');
  const result = await listPorts();
  assert.equal(typeof result.ok, 'boolean');
  if (result.ok) assert.ok(Array.isArray(result.ports));
});

test('port errors are explained in words a timing crew can act on', () => {
  assert.match(openErrorHelp('COM3', new Error('Opening COM3: Access denied')), /in use/);
  assert.match(
    openErrorHelp('/dev/ttyUSB0', new Error('Error: No such file or directory')),
    /not found/,
  );
  const denied = openErrorHelp('/dev/ttyUSB0', new Error('Error: Permission denied'));
  assert.match(denied, process.platform === 'linux' ? /dialout/ : /Permission denied/);
  assert.match(openErrorHelp('COM9', new Error('weird')), /Could not open COM9: weird/);
});
