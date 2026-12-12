// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { SOCKET_JOINS_PER_MINUTE } from '../../src/auth/rateLimit.js';
import { EVENTS } from '../../src/realtime/events.js';
import { RATE_LIMITED, socketLimits } from '../../src/realtime/limits.js';
import { startTestServer } from '../helpers/server.js';

/**
 * @param {import('node:test').TestContext} t
 * @param {string} url
 */
function client(t, url) {
  const socket = connect(url, { transports: ['websocket'], reconnection: false, forceNew: true });
  t.after(() => socket.close());
  return socket;
}

/**
 * Whether the socket connects, or the error it was refused with.
 * @param {import('socket.io-client').Socket} socket
 * @returns {Promise<true | Error>}
 */
function outcome(socket) {
  return new Promise((resolve) => {
    socket.once('connect', () => resolve(true));
    socket.once('connect_error', (err) => resolve(err));
  });
}

/** A handshake request from `address`. @param {string} address */
const handshake = (address) =>
  /** @type {import('node:http').IncomingMessage} */ (
    /** @type {unknown} */ ({ socket: { remoteAddress: address } })
  );

/** An engine connection from `address`, with a `close()` that ends it. @param {string} address */
function engineSocket(address) {
  /** @type {(() => void)[]} */
  const onClose = [];
  return {
    remoteAddress: address,
    /** @param {'close'} _event @param {() => void} fn */
    once: (_event, fn) => onClose.push(fn),
    close: () => {
      for (const fn of onClose) fn();
    },
  };
}

test('realtime connections open at once are refused at the handshake past the limit', async (t) => {
  const { url } = await startTestServer(t, { env: { AXTIME_SOCKETS_PER_ADDRESS: '2' } });
  assert.equal(await outcome(client(t, url)), true);
  assert.equal(await outcome(client(t, url)), true);
  const third = await outcome(client(t, url));
  assert.ok(third instanceof Error, 'refused');
  // A transport error, not a socket.io one, so the web app's client keeps retrying.
  assert.equal(/** @type {any} */ (third).type, 'TransportError');
});

test('closing a connection makes room for another', () => {
  const limiter = socketLimits({
    socketsPerAddress: 1,
    socketConnectsPerMinute: 0,
    socketJoinsPerMinute: 0,
  });
  assert.equal(limiter.allow(handshake('192.168.1.20')), true);
  const first = engineSocket('192.168.1.20');
  limiter.track(first);
  assert.equal(limiter.allow(handshake('192.168.1.20')), false);
  assert.equal(limiter.allow(handshake('192.168.1.21')), true, 'another address is not affected');
  first.close();
  assert.equal(limiter.allow(handshake('192.168.1.20')), true);
});

test('new connections per minute are limited per address, counting only those let in', () => {
  let now = 1_000_000;
  const limiter = socketLimits(
    { socketsPerAddress: 1, socketConnectsPerMinute: 3, socketJoinsPerMinute: 0 },
    { clock: () => now },
  );
  for (let i = 0; i < 3; i++) {
    assert.equal(limiter.allow(handshake('192.168.1.20')), true, `connection ${i + 1}`);
    const raw = engineSocket('192.168.1.20');
    limiter.track(raw);
    // Refused while one is open; these tries don't use up the minute.
    assert.equal(limiter.allow(handshake('192.168.1.20')), false);
    raw.close();
  }
  assert.equal(limiter.allow(handshake('192.168.1.20')), false, 'the fourth this minute');
  assert.equal(limiter.allow(handshake('192.168.1.21')), true, 'another address is not affected');
  now += 60_000;
  assert.equal(limiter.allow(handshake('192.168.1.20')), true, 'a new minute starts over');
});

test('joins past the limit are refused; leaving and the time are not counted', async (t) => {
  const { url } = await startTestServer(t);
  const socket = client(t, url);
  assert.equal(await outcome(socket), true);
  /** @returns {Promise<any>} */
  const join = () =>
    new Promise((resolve) =>
      socket.emit(EVENTS.STREAM_JOIN, { eventId: 999, stream: 'results' }, resolve),
    );
  for (let i = 0; i < SOCKET_JOINS_PER_MINUTE; i++) {
    assert.deepEqual(await join(), { ok: false, error: 'not_found' }, `join ${i + 1}`);
  }
  assert.deepEqual(await join(), { ok: false, error: RATE_LIMITED });
  const time = await new Promise((resolve) => socket.emit(EVENTS.SYSTEM_PING, resolve));
  assert.equal(typeof (/** @type {any} */ (time).serverTime), 'number', 'the time still answers');
  assert.equal(socket.connected, true);
});

test('a rate limit of 0 turns the realtime limits off too', async (t) => {
  const { url } = await startTestServer(t, {
    env: { AXTIME_RATE_LIMIT: '0', AXTIME_SOCKETS_PER_ADDRESS: '1' },
  });
  for (let i = 0; i < 3; i++) assert.equal(await outcome(client(t, url)), true);
});
