// SPDX-License-Identifier: GPL-3.0-only
import { Server } from 'socket.io';
import { EVENTS } from './events.js';

// Event streams and resync (conventions §6), implemented in P4B when there is state to sync:
// clients join `event:<id>:<stream>` rooms and get `<stream>:init` with a snapshot, then
// incremental messages that each carry a per-event `seq`. On reconnect a client sends its last
// `seq`; if it missed anything the server sends a fresh snapshot instead of replaying.

/**
 * Attach socket.io to the HTTP server.
 *
 * @param {import('node:http').Server} httpServer
 * @param {object} deps
 * @param {import('../log.js').Logger} deps.log
 * @param {string} deps.version
 * @param {() => number} [deps.clock] Epoch ms.
 * @returns {Server}
 */
export function attachRealtime(httpServer, { log, version, clock = Date.now }) {
  const io = new Server(httpServer, {
    // The web app bundles socket.io-client, so the server doesn't need to serve it.
    serveClient: false,
    // No `cors` option: only our own pages may connect. Browsers don't apply CORS to
    // WebSockets, so check the Origin header ourselves too.
    allowRequest: (req, callback) => callback(null, isSameOrigin(req)),
  });

  io.on('connection', (socket) => {
    log.debug(`socket connected ${socket.id}`, { address: socket.handshake.address });
    socket.emit(EVENTS.SYSTEM_HELLO, { version, serverTime: clock() });

    socket.on(EVENTS.SYSTEM_PING, (ack) => {
      if (typeof ack === 'function') ack({ serverTime: clock() });
    });

    socket.on('disconnect', (reason) => {
      log.debug(`socket disconnected ${socket.id}`, { reason });
    });
  });

  return io;
}

/**
 * True when the request has no Origin header (not from a browser page) or the Origin's host
 * matches the Host header, i.e. the page was served by this server.
 * @param {import('node:http').IncomingMessage} req
 * @returns {boolean}
 */
export function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}
