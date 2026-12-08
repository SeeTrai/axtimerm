// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { mdnsAnswer, startMdns } from '../src/mdns.js';
import { memoryLogger } from './helpers/log.js';

const addresses = [{ address: '192.168.4.20', netmask: '255.255.255.0' }];

test('mdnsAnswer answers A and ANY questions for our name only, any letter case', () => {
  const context = { host: 'axtime.local', addresses, remote: '192.168.4.101' };
  const answer = mdnsAnswer({ questions: [{ name: 'AXtime.local', type: 'A' }] }, context);
  assert.deepEqual(answer, {
    answers: [
      { name: 'axtime.local', type: 'A', class: 'IN', ttl: 120, flush: true, data: '192.168.4.20' },
    ],
  });
  assert.ok(mdnsAnswer({ questions: [{ name: 'axtime.local', type: 'ANY' }] }, context));
  assert.equal(mdnsAnswer({ questions: [{ name: 'axtime.local', type: 'AAAA' }] }, context), null);
  assert.equal(mdnsAnswer({ questions: [{ name: 'printer.local', type: 'A' }] }, context), null);
  assert.equal(mdnsAnswer({}, context), null);
  // No network: say nothing rather than an empty answer.
  assert.equal(
    mdnsAnswer({ questions: [{ name: 'axtime.local', type: 'A' }] }, { ...context, addresses: [] }),
    null,
  );
});

/** A stand-in for multicast-dns that records what is sent. */
function fakeMdns() {
  const mdns = Object.assign(new EventEmitter(), {
    /** @type {unknown[][]} */
    sent: [],
    destroyed: false,
    respond: (/** @type {unknown[]} */ ...args) => mdns.sent.push(args),
    destroy: () => {
      mdns.destroyed = true;
    },
  });
  return mdns;
}

test('startMdns multicasts answers to mDNS queries and replies directly to plain DNS clients', async () => {
  const mdns = fakeMdns();
  const log = memoryLogger();
  /** @type {any} */
  const interfaces = { wlan0: [{ family: 'IPv4', internal: false, ...addresses[0] }] };
  const stop = await startMdns({
    name: 'axtime',
    log,
    interfaces: () => interfaces,
    create: async () => /** @type {any} */ (mdns),
  });
  const questions = [{ name: 'axtime.local', type: 'A' }];
  mdns.emit('query', { id: 0, questions }, { address: '192.168.4.101', port: 5353 });
  mdns.emit('query', { id: 7, questions }, { address: '192.168.4.102', port: 50000 });
  mdns.emit('query', { id: 8, questions: [{ name: 'other.local', type: 'A' }] }, { port: 5353 });
  assert.equal(mdns.sent.length, 2);
  assert.equal(mdns.sent[0].length, 1);
  const [direct, to] = /** @type {[any, any]} */ (mdns.sent[1]);
  assert.equal(direct.id, 7);
  assert.deepEqual(direct.questions, questions);
  assert.deepEqual(to, { address: '192.168.4.102', port: 50000 });
  stop();
  assert.ok(mdns.destroyed);
});

test('startMdns logs and carries on when multicast DNS can’t start', async () => {
  const log = memoryLogger();
  const stop = await startMdns({
    name: 'axtime',
    log,
    create: async () => {
      throw new Error('EADDRINUSE');
    },
  });
  stop();
  assert.match(log.lines.join('\n'), /use the IP address instead/);
});
