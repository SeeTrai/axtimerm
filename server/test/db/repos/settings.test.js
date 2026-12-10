// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { machineSettingsRepo, settingsRepo } from '../../../src/db/repos/settings.js';
import { testDb } from '../../helpers/db.js';

test('get returns the fallback for a missing key', (t) => {
  const settings = settingsRepo(testDb(t));
  assert.equal(settings.get('missing'), undefined);
  assert.equal(settings.get('missing', 7), 7);
});

test('set stores JSON values and overwrites existing ones', (t) => {
  let now = 1000;
  const db = testDb(t, { clock: () => now });
  const settings = settingsRepo(db);
  settings.set('display', { theme: 'dark', fontScale: 1.2 });
  assert.deepEqual(settings.get('display'), { theme: 'dark', fontScale: 1.2 });

  now = 2000;
  settings.set('display', null);
  assert.equal(settings.get('display', 'fallback'), null);
  const row = db.prepare("SELECT updated_at FROM settings WHERE key = 'display'").get();
  assert.equal(row?.updated_at, 2000);
});

test('set refuses undefined and remove deletes', (t) => {
  const settings = settingsRepo(testDb(t));
  assert.throws(() => settings.set('x', undefined), /needs a value/);
  settings.set('x', 1);
  assert.equal(settings.remove('x'), true);
  assert.equal(settings.remove('x'), false);
  assert.equal(settings.get('x'), undefined);
});

test('timer settings belong to each computer, starting from the shared ones', (t) => {
  const db = testDb(t);
  const shared = settingsRepo(db);
  shared.set('hardware', { port: 'COM3' }); // saved before phase 12
  shared.set('theme', 'dark');
  const laptop = machineSettingsRepo(db, 'laptop-id');
  const pi = machineSettingsRepo(db, 'pi-id');
  assert.deepEqual(pi.get('hardware'), { port: 'COM3' });

  pi.set('hardware', { port: '/dev/ttyUSB0' });
  assert.deepEqual(pi.get('hardware'), { port: '/dev/ttyUSB0' });
  assert.deepEqual(laptop.get('hardware'), { port: 'COM3' });
  assert.deepEqual(shared.get('hardware'), { port: 'COM3' });
  // Other keys stay shared.
  laptop.set('theme', 'light');
  assert.equal(pi.get('theme'), 'light');
});
