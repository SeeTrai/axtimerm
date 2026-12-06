// SPDX-License-Identifier: GPL-3.0-only
import { Server } from 'socket.io';
import { authResolver } from '../auth/middleware.js';
import { can } from '../auth/permissions.js';
import { eventsRepo } from '../db/repos/events.js';
import { participantsRepo } from '../db/repos/participants.js';
import { EVENTS, STREAMS } from './events.js';
import { roomFor } from './hub.js';

// Event streams and resync (conventions §6): clients join `event:<id>:<stream>` rooms and get
// `<stream>:init` with a snapshot, then incremental messages that each carry a per-event `seq`.
// On reconnect a client sends its last `seq`; if it missed anything the server sends a fresh
// snapshot instead of replaying.

/**
 * What each stream needs to join, and its snapshot.
 * @typedef {object} StreamDef
 * @property {import('../auth/permissions.js').Permission[]} permissions Any one is enough.
 * @property {string} initEvent
 * @property {(eventId: number) => object} snapshot
 */

/**
 * @param {import('../db/sqlite.js').Db} db
 * @returns {Record<string, StreamDef>}
 */
function streamDefs(db) {
  const participants = participantsRepo(db);
  return {
    // Registration has contact-free but still private details (paid, notes), so it needs one of
    // the registration-table permissions.
    [STREAMS.REG]: {
      permissions: ['registration.manage', 'checkin.drivers', 'tech.inspect'],
      initEvent: EVENTS.REG_INIT,
      snapshot: (eventId) => ({ items: participants.listByEvent(eventId) }),
    },
  };
}

/**
 * Attach socket.io to the HTTP server.
 *
 * @param {import('node:http').Server} httpServer
 * @param {object} deps
 * @param {import('../log.js').Logger} deps.log
 * @param {string} deps.version
 * @param {() => number} [deps.clock] Epoch ms.
 * @param {import('../db/sqlite.js').Db} [deps.db] Without it, streams can't be joined.
 * @param {import('./hub.js').Hub} [deps.hub]
 * @returns {Server}
 */
export function attachRealtime(httpServer, { log, version, clock = Date.now, db, hub }) {
  const io = new Server(httpServer, {
    // The web app bundles socket.io-client, so the server doesn't need to serve it.
    serveClient: false,
    // No `cors` option: only our own pages may connect. Browsers don't apply CORS to
    // WebSockets, so check the Origin header ourselves too.
    allowRequest: (req, callback) => callback(null, isSameOrigin(req)),
  });

  hub?.attach(io);
  const resolveAuth = db ? authResolver(db) : () => null;
  const events = db ? eventsRepo(db) : null;
  const streams = db ? streamDefs(db) : {};

  io.on('connection', (socket) => {
    log.debug(`socket connected ${socket.id}`, { address: socket.handshake.address });
    socket.emit(EVENTS.SYSTEM_HELLO, { version, serverTime: clock() });

    socket.on(EVENTS.SYSTEM_PING, (ack) => {
      if (typeof ack === 'function') ack({ serverTime: clock() });
    });

    socket.on(EVENTS.STREAM_JOIN, (request, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const { eventId, stream, seq } = request ?? {};
      const def = typeof stream === 'string' ? streams[stream] : undefined;
      const event = Number.isInteger(eventId) ? events?.getById(eventId) : null;
      if (!def || !event || !hub) {
        reply({ ok: false, error: 'not_found' });
        return;
      }
      // The cookie is read again on every join: logging in or out changes it, and a session can
      // expire while the socket stays open.
      const auth = resolveAuth(socket.request.headers.cookie);
      const scope = { clubId: event.clubId, eventId: event.id };
      if (!def.permissions.some((perm) => can(auth, perm, scope))) {
        reply({ ok: false, error: auth ? 'forbidden' : 'unauthorized' });
        return;
      }
      socket.join(roomFor(event.id, stream));
      const current = hub.currentSeq(event.id);
      const upToDate = seq === current;
      reply({ ok: true, seq: current, upToDate });
      if (!upToDate) {
        socket.emit(def.initEvent, { eventId: event.id, seq: current, ...def.snapshot(event.id) });
      }
    });

    socket.on(EVENTS.STREAM_LEAVE, (request) => {
      const { eventId, stream } = request ?? {};
      if (Number.isInteger(eventId) && typeof stream === 'string') {
        socket.leave(roomFor(eventId, stream));
      }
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
