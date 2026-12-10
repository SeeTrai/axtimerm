// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  computerText,
  isPrerelease,
  megabytes,
  percent,
  runsText,
} from '../../../web/src/serverSettings.js';

test('the computer and how AXti.me runs, in words', () => {
  assert.equal(computerText({ platform: 'linux', arch: 'arm64' }), 'Raspberry Pi or Linux (ARM64)');
  assert.equal(computerText({ platform: 'linux', arch: 'x64' }), 'Linux (x64)');
  assert.equal(computerText({ platform: 'darwin', arch: 'arm64' }), 'Mac (Apple silicon)');
  assert.equal(computerText({ platform: 'darwin', arch: 'x64' }), 'Mac (Intel)');
  assert.equal(computerText({ platform: 'win32', arch: 'x64' }), 'Windows (x64)');
  assert.match(runsText({ packaged: true, service: true }), /service/);
  assert.equal(runsText({ packaged: true, service: false }), 'Started by hand');
  assert.match(runsText({ packaged: false, service: false }), /source/);
});

test('download sizes and progress', () => {
  assert.equal(megabytes(45_292_677), '45 MB');
  assert.equal(megabytes(10), '1 MB');
  assert.equal(percent({ received: 0, total: 0 }), 0);
  assert.equal(percent({ received: 1, total: 3 }), 33);
  assert.equal(percent({ received: 5, total: 3 }), 100);
});

test('a pre-release copy offers pre-releases', () => {
  assert.equal(isPrerelease('3.0.0-alpha.2'), true);
  assert.equal(isPrerelease('3.0.0'), false);
});
