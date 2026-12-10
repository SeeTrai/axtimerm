// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { INSTALL_ID_FILE, installName, loadInstall } from '../src/install.js';
import { tempDir } from './helpers/tmp.js';

test('the install id is made once and kept in the data folder', (t) => {
  const dir = tempDir(t);
  const first = loadInstall(dir, { name: 'trailer-pi.local' });
  assert.match(first.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(first.name, 'trailer-pi');
  assert.equal(readFileSync(path.join(dir, INSTALL_ID_FILE), 'utf8').trim(), first.id);
  assert.equal(loadInstall(dir).id, first.id);
});

test('a damaged id file is made again', (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, INSTALL_ID_FILE), 'not an id\n');
  const install = loadInstall(dir);
  assert.notEqual(install.id, 'not an id');
  assert.equal(loadInstall(dir).id, install.id);
});

test('the computer’s name fits live’s list: at most 60 characters, never empty', () => {
  assert.equal(installName('  Timing Laptop  '), 'Timing Laptop');
  assert.equal(installName('x'.repeat(80)).length, 60);
  assert.equal(installName(''), 'AXti.me RM');
  assert.equal(installName('\u0000\u0007'), 'AXti.me RM');
});
