// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phoneUrl } from '../../../web/src/lan.js';

test('phoneUrl keeps a network origin and swaps localhost for the best network address', () => {
  const path = '/c/demo/events/4';
  const lanUrls = ['http://192.168.4.20:5181', 'http://10.0.0.5:5181'];
  assert.equal(
    phoneUrl({ origin: 'http://10.0.0.5:5181', lanUrls, path }),
    'http://10.0.0.5:5181/c/demo/events/4',
  );
  for (const origin of ['http://localhost:5181', 'http://127.0.0.1:5181', 'http://[::1]:5181']) {
    assert.equal(phoneUrl({ origin, lanUrls, path }), 'http://192.168.4.20:5181/c/demo/events/4');
    assert.equal(phoneUrl({ origin, lanUrls: [], path }), null, origin);
  }
  // axtime.local: Android phones that can't look it up still get a working QR code.
  assert.equal(
    phoneUrl({ origin: 'http://AXtime.local:5181', lanUrls, path }),
    'http://192.168.4.20:5181/c/demo/events/4',
  );
  assert.equal(
    phoneUrl({ origin: 'http://axtime.local:5181', lanUrls: [], path }),
    'http://axtime.local:5181/c/demo/events/4',
  );
});
