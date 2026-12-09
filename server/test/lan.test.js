// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressesFacing, lanAddresses, lanUrls } from '../src/lan.js';

/** @param {string} address @param {string} [netmask] */
const v4 = (address, netmask = '255.255.255.0') => ({
  family: 'IPv4',
  address,
  netmask,
  internal: false,
});

test('phone addresses put the event network first and virtual adapters last', () => {
  /** @type {any} */
  const interfaces = {
    lo: [{ ...v4('127.0.0.1', '255.0.0.0'), internal: true }],
    docker0: [v4('172.17.0.1', '255.255.0.0')],
    'vEthernet (WSL)': [v4('192.168.80.1', '255.255.240.0')],
    en5: [v4('169.254.10.2', '255.255.0.0')],
    eth0: [v4('10.0.0.5')],
    wlan0: [v4('192.168.4.20'), { family: 'IPv6', address: 'fe80::1', internal: false }],
    tailscale0: [v4('100.64.1.2', '255.192.0.0')],
  };
  assert.deepEqual(
    lanAddresses(interfaces).map((a) => a.address),
    ['192.168.4.20', '10.0.0.5', '169.254.10.2', '192.168.80.1', '172.17.0.1', '100.64.1.2'],
  );
  assert.deepEqual(lanUrls('0.0.0.0', 5181, interfaces).slice(0, 3), [
    'http://localhost:5181',
    'http://192.168.4.20:5181',
    'http://10.0.0.5:5181',
  ]);
});

test('an mDNS answer names the address on the asking phone’s network', () => {
  const addresses = [
    { address: '192.168.4.20', netmask: '255.255.255.0' },
    { address: '10.0.0.5', netmask: '255.255.0.0' },
  ];
  assert.deepEqual(addressesFacing('10.0.33.7', addresses), ['10.0.0.5']);
  assert.deepEqual(addressesFacing('192.168.4.101', addresses), ['192.168.4.20']);
  // Nothing in common (or an IPv6 asker): every address, best first.
  assert.deepEqual(addressesFacing('172.20.0.9', addresses), ['192.168.4.20', '10.0.0.5']);
  assert.deepEqual(addressesFacing('fe80::2', addresses), ['192.168.4.20', '10.0.0.5']);
});
