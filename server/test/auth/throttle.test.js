// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLoginThrottle } from '../../src/auth/throttle.js';

test('locks after 5 failures for 30 s, doubling up to 15 minutes', () => {
  let now = 0;
  const throttle = createLoginThrottle({ clock: () => now });
  const key = '192.168.1.20|timing';
  const failFive = () => {
    for (let i = 0; i < 5; i++) {
      assert.deepEqual(throttle.check(key), { allowed: true, retryAfterMs: 0 });
      throttle.fail(key);
    }
  };

  failFive();
  assert.deepEqual(throttle.check(key), { allowed: false, retryAfterMs: 30_000 });
  now += 30_000;
  failFive();
  assert.deepEqual(throttle.check(key), { allowed: false, retryAfterMs: 60_000 });

  for (let round = 0; round < 6; round++) {
    now += 15 * 60_000;
    failFive();
  }
  assert.deepEqual(throttle.check(key), { allowed: false, retryAfterMs: 15 * 60_000 });
});

test('a success resets the count, and keys are independent', () => {
  let now = 0;
  const throttle = createLoginThrottle({ clock: () => now });
  for (let i = 0; i < 4; i++) throttle.fail('a');
  throttle.succeed('a');
  for (let i = 0; i < 4; i++) throttle.fail('a');
  assert.deepEqual(throttle.check('a'), { allowed: true, retryAfterMs: 0 });
  for (let i = 0; i < 5; i++) throttle.fail('b');
  assert.equal(throttle.check('b').allowed, false);
  assert.equal(throttle.check('a').allowed, true);
  now += 1;
});

test('the throttle keeps a bounded number of keys, dropping the least recently used', () => {
  let now = 0;
  const throttle = createLoginThrottle({ clock: () => now, maxFailures: 2, maxEntries: 3 });
  throttle.fail('a');
  throttle.fail('a'); // locked
  for (const key of ['b', 'c']) throttle.fail(key);
  throttle.fail('c');
  assert.equal(throttle.check('a').allowed, false);
  now += 1;
  throttle.fail('d'); // evicts 'a', the least recently used
  assert.equal(throttle.check('a').allowed, true);
  assert.equal(throttle.check('c').allowed, false, 'c is still locked');
});

test('idle keys are pruned', () => {
  let now = 0;
  const throttle = createLoginThrottle({ clock: () => now, maxFailures: 1, maxLockMs: 1000 });
  throttle.fail('old');
  assert.equal(throttle.check('old').allowed, false);
  now += 70_000;
  throttle.fail('new');
  // 'old' was idle for longer than twice the longest lock, so it is gone, not just unlocked.
  now -= 69_500;
  assert.equal(throttle.check('old').allowed, true);
});
