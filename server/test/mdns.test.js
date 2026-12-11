// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { mdnsAnswer, SERVICE_TYPE, serviceInstanceName, startMdns } from '../src/mdns.js';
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

const service = { instance: 'AXtime RM on laptop', port: 5181, txt: ['v=3.0.0', 'api=/api/v1'] };
const fullName = 'AXtime RM on laptop._axtime._tcp.local';

test('mdnsAnswer advertises the _axtime._tcp Bonjour service with SRV, TXT and A records', () => {
  const context = { host: 'axtime.local', addresses, remote: '192.168.4.101', service };
  const browse = mdnsAnswer({ questions: [{ name: SERVICE_TYPE, type: 'PTR' }] }, context);
  assert.deepEqual(browse?.answers, [
    { name: SERVICE_TYPE, type: 'PTR', class: 'IN', ttl: 4500, data: fullName },
  ]);
  const extra = /** @type {any[]} */ (browse?.additionals);
  assert.deepEqual(
    extra.map((r) => r.type),
    ['SRV', 'TXT', 'A'],
  );
  assert.deepEqual(extra[0].data, { priority: 0, weight: 0, port: 5181, target: 'axtime.local' });
  assert.deepEqual(extra[1].data, ['v=3.0.0', 'api=/api/v1']);
  assert.equal(extra[2].data, '192.168.4.20');

  // Asking the instance directly (as iOS does to resolve it), in any letter case.
  const resolve = mdnsAnswer(
    {
      questions: [
        { name: fullName.toUpperCase(), type: 'SRV' },
        { name: fullName, type: 'TXT' },
      ],
    },
    context,
  );
  assert.deepEqual(
    resolve?.answers.map((/** @type {any} */ r) => r.type),
    ['SRV', 'TXT'],
  );
  assert.deepEqual(
    resolve?.additionals?.map((/** @type {any} */ r) => r.type),
    ['A'],
  );

  // Tools that list every service type see ours.
  const types = mdnsAnswer(
    { questions: [{ name: '_services._dns-sd._udp.local', type: 'PTR' }] },
    context,
  );
  assert.ok(types);
  assert.equal(/** @type {any} */ (types.answers[0]).data, SERVICE_TYPE);

  // The same question twice gets one answer; other services and no service stay quiet.
  const twice = mdnsAnswer(
    {
      questions: [
        { name: SERVICE_TYPE, type: 'PTR' },
        { name: SERVICE_TYPE, type: 'PTR' },
      ],
    },
    context,
  );
  assert.equal(twice?.answers.length, 1);
  assert.equal(twice?.additionals?.length, 3);
  assert.equal(
    mdnsAnswer({ questions: [{ name: '_ipp._tcp.local', type: 'PTR' }] }, context),
    null,
  );
  assert.equal(
    mdnsAnswer(
      { questions: [{ name: SERVICE_TYPE, type: 'PTR' }] },
      { ...context, service: undefined },
    ),
    null,
  );
});

test('serviceInstanceName is one DNS label: no dots, at most 63 characters', () => {
  assert.equal(serviceInstanceName('chriss-mbp.lan'), 'AXtime RM on chriss-mbp');
  assert.equal(serviceInstanceName('raspberrypi'), 'AXtime RM on raspberrypi');
  assert.equal(serviceInstanceName(''), 'AXtime RM');
  assert.equal(serviceInstanceName('odd!name'), 'AXtime RM on oddname');
  assert.ok(serviceInstanceName('x'.repeat(100)).length <= 63);
});

test('startMdns answers a Bonjour browse from the responder facing the phone', async () => {
  /** @type {Record<string, ReturnType<typeof fakeMdns>>} */
  const opened = {};
  /** @type {any} */
  const interfaces = { eth0: [eth], wlan0: [wlan] };
  const responder = await startMdns({
    name: 'axtime',
    log: memoryLogger(),
    service,
    interfaces: () => interfaces,
    create: async (ip) => {
      opened[ip] = fakeMdns();
      return /** @type {any} */ (opened[ip]);
    },
  });
  // Each network hears the service announced as soon as its responder starts.
  for (const [ip, mdns] of Object.entries(opened)) {
    assert.equal(mdns.sent.length, 1);
    const hello = /** @type {any} */ (mdns.sent[0][0]);
    assert.deepEqual(
      hello.answers.map((/** @type {any} */ r) => r.type),
      ['PTR', 'SRV', 'TXT', 'A'],
    );
    assert.equal(hello.answers[3].data, ip);
    assert.ok(hello.answers.every((/** @type {any} */ r) => r.ttl > 0));
  }
  const questions = [{ name: SERVICE_TYPE, type: 'PTR' }];
  for (const mdns of Object.values(opened)) {
    mdns.emit('query', { id: 0, questions }, { address: '192.168.4.101', port: 5353 });
  }
  assert.equal(opened['192.168.4.20'].sent.length, 2);
  assert.equal(opened['10.0.0.5'].sent.length, 1);
  const sent = /** @type {any} */ (opened['192.168.4.20'].sent[1][0]);
  assert.equal(sent.answers[0].data, fullName);
  responder.stop();
  // Stopping says goodbye (TTL 0) on each network before closing.
  for (const mdns of Object.values(opened)) {
    const bye = /** @type {any} */ (mdns.sent.at(-1)?.[0]);
    assert.ok(bye.answers.every((/** @type {any} */ r) => r.ttl === 0));
    assert.ok(mdns.destroyed);
  }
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

const wlan = { family: 'IPv4', internal: false, address: '192.168.4.20', netmask: '255.255.255.0' };
const eth = { family: 'IPv4', internal: false, address: '10.0.0.5', netmask: '255.255.255.0' };

test('startMdns answers from the responder on the asking phone’s network, multicast or direct', async () => {
  /** @type {Record<string, ReturnType<typeof fakeMdns>>} */
  const opened = {};
  const log = memoryLogger();
  /** @type {any} */
  const interfaces = { eth0: [eth], wlan0: [wlan] };
  const responder = await startMdns({
    name: 'axtime',
    log,
    interfaces: () => interfaces,
    create: async (ip) => {
      opened[ip] = fakeMdns();
      return /** @type {any} */ (opened[ip]);
    },
  });
  assert.deepEqual(Object.keys(opened).sort(), ['10.0.0.5', '192.168.4.20']);
  assert.equal(responder.active(), true);
  const questions = [{ name: 'axtime.local', type: 'A' }];
  // Linux hands a multicast query to every socket on the port: both responders hear it, only
  // the Wi-Fi one (same network as the phone) answers.
  for (const mdns of Object.values(opened)) {
    mdns.emit('query', { id: 0, questions }, { address: '192.168.4.101', port: 5353 });
    mdns.emit('query', { id: 7, questions }, { address: '10.0.0.9', port: 50000 });
    mdns.emit('query', { id: 8, questions: [{ name: 'other.local', type: 'A' }] }, { port: 5353 });
  }
  const wifi = opened['192.168.4.20'];
  const wired = opened['10.0.0.5'];
  assert.equal(wifi.sent.length, 1);
  assert.equal(wifi.sent[0].length, 1);
  assert.equal(/** @type {any} */ (wifi.sent[0][0]).answers[0].data, '192.168.4.20');
  assert.equal(wired.sent.length, 1);
  const [direct, to] = /** @type {[any, any]} */ (wired.sent[0]);
  assert.equal(direct.id, 7);
  assert.equal(direct.answers[0].data, '10.0.0.5');
  assert.deepEqual(direct.questions, questions);
  assert.deepEqual(to, { address: '10.0.0.9', port: 50000 });
  responder.stop();
  assert.ok(wifi.destroyed && wired.destroyed);
  assert.equal(responder.active(), false);
});

test('startMdns is inactive when nothing can answer, and drops a responder that fails', async () => {
  const log = memoryLogger();
  /** @type {any} */
  const interfaces = { wlan0: [wlan] };
  const failing = await startMdns({
    name: 'axtime',
    log,
    interfaces: () => interfaces,
    create: async () => {
      throw new Error('EADDRINUSE');
    },
  });
  assert.equal(failing.active(), false);
  failing.stop();
  assert.match(log.lines.join('\n'), /use the IP address instead/);

  const mdns = fakeMdns();
  const working = await startMdns({
    name: 'axtime',
    log,
    interfaces: () => interfaces,
    create: async () => /** @type {any} */ (mdns),
  });
  assert.equal(working.active(), true);
  mdns.emit('error', new Error('network gone'));
  assert.equal(working.active(), false);
  assert.ok(mdns.destroyed);
  working.stop();
});
