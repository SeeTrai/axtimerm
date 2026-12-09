// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  generateTemporaryPassword,
  hashPassword,
  needsRehash,
  SCRYPT_PARAMS,
  verifyPassword,
} from '../../src/auth/password.js';

test('hash and verify round trip with the real parameters', async () => {
  const hash = await hashPassword('correct horse battery');
  assert.match(hash, /^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.equal(await verifyPassword('correct horse battery', hash), true);
  assert.equal(await verifyPassword('correct horse batterY', hash), false);
  assert.equal(await verifyPassword('', hash), false);
});

test('the same password hashes differently each time (random salt)', async () => {
  const params = { N: 2 ** 10 };
  assert.notEqual(await hashPassword('same', params), await hashPassword('same', params));
});

test('unicode passwords are normalized before hashing', async () => {
  const hash = await hashPassword('café-päss', { N: 2 ** 10 });
  assert.equal(await verifyPassword('café-päss', hash), true);
});

test('missing, malformed or tampered hashes never verify', async () => {
  for (const stored of [
    null,
    undefined,
    '',
    'plain-text-password',
    'scrypt$abc$8$1$c2FsdA==$aGFzaA==',
    'scrypt$1048577$8$1$c2FsdA==$aGFzaA==', // absurd cost
    'bcrypt$10$8$1$c2FsdA==$aGFzaA==',
    'scrypt$1024$8$1$$aGFzaA==',
    'scrypt$32769$8$1$c2FsdA==$aGFzaA==', // N not a power of two
    'scrypt$1$8$1$c2FsdA==$aGFzaA==', // N too small
  ]) {
    assert.equal(await verifyPassword('anything', stored), false, String(stored));
  }
});

test('needsRehash flags weaker parameters', async () => {
  assert.equal(needsRehash(await hashPassword('x')), false);
  assert.equal(needsRehash(await hashPassword('x', { N: 2 ** 10 })), true);
  assert.equal(needsRehash(await hashPassword('x', { N: 2 ** 10, keyLength: 32 })), true);
  assert.equal(needsRehash(null), true);
  assert.equal(SCRYPT_PARAMS.N, 2 ** 15);
});

test('temporary passwords are long enough, unambiguous and different each time', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const pw = generateTemporaryPassword();
    assert.match(pw, /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
    assert.ok(pw.length >= 10);
    seen.add(pw);
  }
  assert.equal(seen.size, 200);
});
