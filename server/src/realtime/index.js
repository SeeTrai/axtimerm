// SPDX-License-Identifier: AGPL-3.0-only
import { Server } from 'socket.io';
import { authResolver } from '../auth/middleware.js';
import { can } from '../auth/permissions.js';
import { limitsOf } from '../auth/rateLimit.js';
import { eventsRepo } from '../db/repos/events.js';
import { EVENTS, STREAMS } from './events.js';
import { roomFor } from './hub.js';
import { socketLimits } from './limits.js';
import { regSnapshotOf } from './snapshots.js';

// Event streams and resync (conventions §6): clients join `event:<id>:<stream>` rooms and get
// `<stream>:init` with a snapshot, then incremental messages that each carry a per-event `seq`.
// On reconnect a client sends its last `seq`; if it missed anything the server sends a fresh
// snapshot instead of replaying.

/**
 * What each stream needs to join, and its snapshot.
 * @typedef {object} StreamDef
 * @property {import('../auth/permissions.js').Permission[]} permissions Any one is enough.
 * @property {boolean} [isPublic] Anyone on the network may join (results are public).
 * @property {string} initEvent
 * @property {(eventId: number) => object} snapshot
 */

/**
 * @param {import('../db/sqlite.js').Db} db
 * @param {ReturnType<typeof import('../services/timing.js').createTimingService>} [timing]
 * @returns {Record<string, StreamDef>}
 */
function streamDefs(db, timing) {
  const regSnapshot = regSnapshotOf(db);
  return {
    // Registration has contact-free but still private details (paid, notes), so it needs one of
    // the registration-table permissions.
    [STREAMS.REG]: {
      permissions: ['registration.manage', 'checkin.drivers', 'tech.inspect'],
      initEvent: EVENTS.REG_INIT,
      snapshot: (eventId) => regSnapshot(eventId),
    },
    ...(timing && {
      // Who is queued and on course: the event-day screens, and since P6.3 the public announcer,
      // on course and timer displays (rm showed these to anyone). Names, cars and classes only,
      // as on the results sheet; changing them still needs a role (API permission checks).
      [STREAMS.QUEUE]: {
        permissions: [],
        isPublic: true,
        initEvent: EVENTS.QUEUE_INIT,
        snapshot: timing.snapshots.queue,
      },
      [STREAMS.CHRONO]: {
        permissions: [],
        isPublic: true,
        initEvent: EVENTS.CHRONO_STATE,
        snapshot: timing.snapshots.chrono,
      },
      // Times and results are on the public results sheet anyway (no contact details).
      [STREAMS.RUNS]: {
        permissions: [],
        isPublic: true,
        initEvent: EVENTS.RUNS_INIT,
        snapshot: timing.snapshots.runs,
      },
      [STREAMS.RESULTS]: {
        permissions: [],
        isPublic: true,
        initEvent: EVENTS.RESULTS_INIT,
        snapshot: timing.snapshots.results,
      },
    }),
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
 * @param {ReturnType<typeof import('../services/timing.js').createTimingService>} [deps.timing]
 *   Gives the queue, runs, results and chrono streams their snapshots.
 * @param {() => import('../services/connectInfo.js').ConnectInfo} [deps.connectInfo] Sent with
 *   `system:hello`, so an app knows the live event and its live sync status straight away.
 * @param {import('../auth/rateLimit.js').Limits} [deps.limits] Connections per address and
 *   messages per connection; the defaults when not given.
 * @returns {Server}
 */
export function attachRealtime(
  httpServer,
  { log, version, clock = Date.now, db, hub, timing, connectInfo, limits = limitsOf() },
) {
  const limiter = socketLimits(limits, { clock });
  const io = new Server(httpServer, {
    // The web app bundles socket.io-client, so the server doesn't need to serve it.
    serveClient: false,
    // No `cors` option: only our own pages may connect. Browsers don't apply CORS to
    // WebSockets, so check the Origin header ourselves too. Called for each new connection's
    // handshake only, where the per-address limits are checked too; a refused client retries.
    allowRequest: (req, callback) => callback(null, isSameOrigin(req) && limiter.allow(req)),
  });

  // Connections per address are counted on the engine's own connections, so one that never
  // joins socket.io's channel counts too (realtime/limits.js).
  io.engine.on('connection', (/** @type {any} */ raw) => limiter.track(raw));

  const resolveAuth = db ? authResolver(db) : () => null;
  const events = db ? eventsRepo(db) : null;
  const streams = db ? streamDefs(db, timing) : {};

  /**
   * Why a socket may not have a stream of this event, or null when it may.
   * @param {import('socket.io').Socket} socket
   * @param {StreamDef} def
   * @param {{ id: number, clubId: number }} event
   * @param {{ touch?: boolean }} [options]
   * @returns {string | null}
   */
  function refusal(socket, def, event, options) {
    if (def.isPublic) return null;
    // The cookie comes from the handshake; logging in or out reconnects the socket (web
    // realtime/socket.js), and an expired or revoked session no longer resolves.
    const auth = resolveAuth(socket.request.headers.cookie, options);
    const scope = { clubId: event.clubId, eventId: event.id };
    if (def.permissions.some((perm) => can(auth, perm, scope))) return null;
    return auth ? 'forbidden' : 'unauthorized';
  }

  hub?.attach(io, (eventId, stream) => {
    const def = Object.hasOwn(streams, stream) ? streams[stream] : undefined;
    const event = events?.getById(eventId);
    if (!def || !event) return () => 'not_found';
    // Anyone may hold a public stream, so its messages go out as one broadcast: socket.io encodes
    // them once instead of once per phone, which matters on a Pi with a crowd watching results.
    if (def.isPublic) return null;
    return (socket) => refusal(socket, def, event, { touch: false });
  });

  io.on('connection', (socket) => {
    limiter.limitJoins(socket, EVENTS.STREAM_JOIN);
    log.debug(`socket connected ${socket.id}`, { address: socket.handshake.address });
    socket.emit(EVENTS.SYSTEM_HELLO, {
      version,
      serverTime: clock(),
      ...(connectInfo && { connect: connectInfo() }),
    });

    socket.on(EVENTS.SYSTEM_PING, (ack) => {
      if (typeof ack === 'function') ack({ serverTime: clock() });
    });

    socket.on(EVENTS.STREAM_JOIN, (request, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const { eventId, stream, seq } = request ?? {};
      // Own properties only: `toString` or `__proto__` would otherwise find an inherited value.
      const def =
        typeof stream === 'string' && Object.hasOwn(streams, stream) ? streams[stream] : undefined;
      const event = Number.isInteger(eventId) ? events?.getById(eventId) : null;
      if (!def || !event || !hub) {
        reply({ ok: false, error: 'not_found' });
        return;
      }
      // Checked again on every join, since a session can expire while the socket stays open.
      const error = refusal(socket, def, event);
      if (error) {
        // A refused rejoin also ends any earlier subscription to the same stream.
        socket.leave(roomFor(event.id, stream));
        reply({ ok: false, error });
        return;
      }
      socket.join(roomFor(event.id, stream));
      const current = hub.currentSeq(event.id, stream);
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
 * Tells every connected device when the live event or its live sync status changes
 * (`system:status`). Those change in many places (going live, publishing, the sync sender's
 * every batch), so `check` compares the whole object instead of each place announcing it;
 * `index.js` calls it every few seconds.
 * @param {object} deps
 * @param {Pick<Server, 'emit'>} deps.io
 * @param {() => import('../services/connectInfo.js').ConnectInfo} deps.connectInfo
 * @returns {{ check: () => boolean }} `check` returns whether it sent a change.
 */
export function connectStatusWatcher({ io, connectInfo }) {
  let last = JSON.stringify(connectInfo());
  return {
    check() {
      const info = connectInfo();
      const now = JSON.stringify(info);
      if (now === last) return false;
      last = now;
      io.emit(EVENTS.SYSTEM_STATUS, info);
      return true;
    },
  };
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
