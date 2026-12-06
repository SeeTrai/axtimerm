// SPDX-License-Identifier: GPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { startServer } from '../../src/index.js';
import { EVENTS } from '../../src/realtime/events.js';
import { isSameOrigin } from '../../src/realtime/index.js';
import { VERSION } from '../../src/version.js';
import { tempDir } from '../helpers/tmp.js';

/** @param {import('node:test').TestContext} t */
async function start(t) {
  const running = await startServer({
    env: { AXTIME_DATA_DIR: tempDir(t), AXTIME_PORT: '0', AXTIME_HOST: '127.0.0.1' },
    stdout: null,
  });
  t.after(() => running.stop());
  return { running, url: `http://127.0.0.1:${running.port}` };
}

/**
 * @param {import('node:test').TestContext} t
 * @param {string} url
 * @param {Partial<import('socket.io-client').ManagerOptions & import('socket.io-client').SocketOptions>} [options]
 */
function client(t, url, options = {}) {
  const socket = connect(url, { transports: ['websocket'], reconnection: false, ...options });
  t.after(() => socket.close());
  return socket;
}

/**
 * Resolve with the arguments of the next `event` on a socket.io client socket.
 * @param {import('socket.io-client').Socket} socket
 * @param {string} event
 * @returns {Promise<any[]>}
 */
function waitFor(socket, event) {
  return new Promise((resolve) => socket.once(event, (...args) => resolve(args)));
}

test('a client connects and receives system:hello with the server version', async (t) => {
  const { url } = await start(t);
  const socket = client(t, url);
  const [hello] = await waitFor(socket, EVENTS.SYSTEM_HELLO);
  assert.equal(hello.version, VERSION);
  assert.equal(typeof hello.serverTime, 'number');
});

test('system:ping is acknowledged with the server time', async (t) => {
  const { url } = await start(t);
  const socket = client(t, url);
  await waitFor(socket, 'connect');
  const reply = await socket.timeout(2000).emitWithAck(EVENTS.SYSTEM_PING);
  assert.equal(typeof reply.serverTime, 'number');
});

test('the HTTP long-polling transport works too (for networks that block WebSockets)', async (t) => {
  const { url } = await start(t);
  const socket = client(t, url, { transports: ['polling'] });
  const [hello] = await waitFor(socket, EVENTS.SYSTEM_HELLO);
  assert.equal(hello.version, VERSION);
});

test('connections from another site are refused', async (t) => {
  const { url } = await start(t);
  const socket = client(t, url, {
    transports: ['polling'],
    extraHeaders: { origin: 'http://evil.example' },
  });
  const [err] = await waitFor(socket, 'connect_error');
  assert.ok(err instanceof Error);
});

test('stopping the server disconnects clients', async (t) => {
  const { running, url } = await start(t);
  const socket = client(t, url);
  await waitFor(socket, 'connect');
  const disconnected = waitFor(socket, 'disconnect');
  await running.stop();
  await disconnected;
});

test('isSameOrigin compares the Origin header with Host', () => {
  /** @param {Record<string, string>} headers */
  const req = (headers) => /** @type {any} */ ({ headers });
  assert.equal(isSameOrigin(req({ host: '192.168.1.5:3000' })), true);
  assert.equal(
    isSameOrigin(req({ host: '192.168.1.5:3000', origin: 'http://192.168.1.5:3000' })),
    true,
  );
  assert.equal(isSameOrigin(req({ host: '192.168.1.5:3000', origin: 'http://other:3000' })), false);
  assert.equal(isSameOrigin(req({ host: 'a', origin: 'not a url' })), false);
});
