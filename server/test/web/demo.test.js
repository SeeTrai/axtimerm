// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO_SPEEDS, deviceToday, timerText } from '../../../web/src/demo.js';
import { DEMO_TIMER_SPEEDS } from '../../src/services/demoTimer.js';

test('deviceToday is the device’s own date', () => {
  assert.equal(deviceToday(new Date(2026, 11, 8, 23, 59)), '2026-12-08');
  assert.equal(deviceToday(new Date(2027, 0, 1, 0, 0)), '2027-01-01');
});

test('the web app offers the speeds the server accepts', () => {
  assert.deepEqual([...DEMO_SPEEDS], [...DEMO_TIMER_SPEEDS]);
});

test('timerText says what the demo timer is doing', () => {
  assert.match(timerText({ running: true, speed: 1, note: '' }), /every 12 seconds/);
  assert.match(timerText({ running: true, speed: 5, note: '' }), /5× speed/);
  assert.equal(
    timerText({ running: false, speed: 1, note: 'Today’s event is over.' }),
    'Today’s event is over.',
  );
  assert.equal(timerText({ running: false, speed: 1, note: '' }), 'Stopped.');
});
