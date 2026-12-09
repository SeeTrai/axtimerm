// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  loadSecretKey,
  SECRET_KEY_FILE,
  SecretKeyError,
  secretBox,
} from '../../src/integrations/secretBox.js';
import { tempDir } from '../helpers/tmp.js';

test('the key is made once, kept, and readable only by its owner', (t) => {
  const dir = tempDir(t);
  const first = loadSecretKey(dir);
  assert.equal(first.length, 32);
  assert.deepEqual(loadSecretKey(dir), first, 'the second load reads the same key');
  if (process.platform !== 'win32') {
    assert.equal(statSync(path.join(dir, SECRET_KEY_FILE)).mode & 0o777, 0o600);
  }
});

test('a key file RM did not make is refused', (t) => {
  const dir = tempDir(t);
  writeFileSync(path.join(dir, SECRET_KEY_FILE), 'not a key\n');
  assert.throws(() => loadSecretKey(dir), /is not a key RM made/);
});

test('sealed text opens with the same key only', (t) => {
  const box = secretBox(loadSecretKey(tempDir(t)));
  const sealed = box.seal('a test password ✓');
  assert.match(sealed, /^v1:/);
  assert.ok(!sealed.includes('test password'));
  assert.notEqual(box.seal('a test password ✓'), sealed, 'a new IV each time');
  assert.equal(box.open(sealed), 'a test password ✓');

  const other = secretBox(loadSecretKey(tempDir(t)));
  assert.equal(other.open(sealed), null, "another data folder's key can't open it");

  const bytes = Buffer.from(sealed.slice(3), 'base64');
  bytes[bytes.length - 1] ^= 1;
  assert.equal(box.open(`v1:${bytes.toString('base64')}`), null, 'a changed byte is refused');
  for (const bad of ['', 'v1:', 'v2:abcd', 'v1:AAAA', 'plain text']) {
    assert.equal(box.open(bad), null, bad);
  }
});

test('a key given as a loader is read on first use, once, and a failure is a SecretKeyError', (t) => {
  const dir = tempDir(t);
  let loads = 0;
  const box = secretBox(() => {
    loads += 1;
    return loadSecretKey(dir);
  });
  assert.equal(loads, 0, 'nothing is read until a secret is needed');
  const sealed = box.seal('x');
  assert.equal(box.open(sealed), 'x');
  assert.equal(loads, 1);

  const broken = tempDir(t);
  writeFileSync(path.join(broken, SECRET_KEY_FILE), 'damaged\n');
  const bad = secretBox(() => loadSecretKey(broken));
  assert.throws(() => bad.seal('x'), SecretKeyError);
  assert.throws(() => bad.open(sealed), /can't read its key for saved passwords/);
});
