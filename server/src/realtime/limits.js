// SPDX-License-Identifier: AGPL-3.0-only
import { addressKey } from '../auth/rateLimit.js';

const MINUTE = 60_000;

/** Addresses remembered at most for the connection rate; expired ones are dropped first. */
const MAX_ADDRESSES = 10_000;

/** What a join past the limit is answered with (the web app tries it again a little later). */
export const RATE_LIMITED = 'rate_limited';

/**
 * Limits on the realtime connections (socket.io), the other half of `auth/rateLimit.js`. Live
 * results reach phones this way, so a device could try to flood it instead of the API: by opening
 * many connections, by opening and dropping them, or by sending join after join (each can cost a
 * snapshot of the event's results).
 *
 * Connections are checked at the handshake (`allow`, for socket.io's `allowRequest`), before
 * anything else is set up, and counted while open from the engine's own connections (`track`), so
 * a client that never joins socket.io's channel is counted too. A refused handshake looks like a
 * network error to socket.io-client, which tries again with its usual backoff, so a phone that
 * was refused gets in once there's room.
 *
 * @param {Pick<import('../auth/rateLimit.js').Limits, 'socketsPerAddress' | 'socketConnectsPerMinute' | 'socketJoinsPerMinute'>} limits
 *   0 turns one off.
 * @param {object} [options]
 * @param {() => number} [options.clock]
 */
export function socketLimits(
  { socketsPerAddress, socketConnectsPerMinute, socketJoinsPerMinute },
  { clock = Date.now } = {},
) {
  /** Connections open now, per address. @type {Map<string, number>} */
  const open = new Map();
  /** Connections let in this minute, per address. @type {Map<string, { count: number, resetAt: number }>} */
  const connects = new Map();

  /** @param {string} key */
  function windowOf(key) {
    const now = clock();
    let window = connects.get(key);
    if (!window || window.resetAt <= now) {
      connects.delete(key);
      if (connects.size >= MAX_ADDRESSES) {
        for (const [k, w] of connects) if (w.resetAt <= now) connects.delete(k);
        // Still full of live windows: drop the oldest (Map order is insertion order).
        while (connects.size >= MAX_ADDRESSES) {
          const oldest = connects.keys().next().value;
          if (oldest === undefined) break;
          connects.delete(oldest);
        }
      }
      window = { count: 0, resetAt: now + MINUTE };
      connects.set(key, window);
    }
    return window;
  }

  return {
    /**
     * Whether a new connection from this request's address may start. Only connections let in
     * count against the minute, so a refused device retrying doesn't keep itself out.
     * Handshakes arriving at the same moment can pass before `track` counts them, so the open
     * limit is approximate; the minute's limit (twice as many) still caps a burst.
     * @param {import('node:http').IncomingMessage} req The handshake request.
     */
    allow(req) {
      const key = addressKey(req.socket.remoteAddress);
      if (socketsPerAddress > 0 && (open.get(key) ?? 0) >= socketsPerAddress) return false;
      if (socketConnectsPerMinute > 0) {
        const window = windowOf(key);
        if (window.count >= socketConnectsPerMinute) return false;
        window.count++;
      }
      return true;
    },

    /**
     * Count an engine connection while it's open (`io.engine.on('connection', …)`).
     * @param {{ remoteAddress: string, once: (event: 'close', fn: () => void) => unknown }} raw
     */
    track(raw) {
      const key = addressKey(raw.remoteAddress);
      open.set(key, (open.get(key) ?? 0) + 1);
      raw.once('close', () => {
        const left = (open.get(key) ?? 1) - 1;
        if (left > 0) open.set(key, left);
        else open.delete(key);
      });
    },

    /**
     * Limit one socket's stream joins (`io.on('connection', …)`). Joins past the limit are
     * answered `rate_limited` and dropped; leaving a stream and asking the time cost nothing and
     * aren't counted.
     * @param {import('socket.io').Socket} socket
     * @param {string} joinEvent
     */
    limitJoins(socket, joinEvent) {
      if (socketJoinsPerMinute <= 0) return;
      let count = 0;
      let resetAt = clock() + MINUTE;
      socket.use((packet, next) => {
        if (packet[0] !== joinEvent) {
          next();
          return;
        }
        const now = clock();
        if (resetAt <= now) {
          count = 0;
          resetAt = now + MINUTE;
        }
        if (++count <= socketJoinsPerMinute) {
          next();
          return;
        }
        const ack = packet.at(-1);
        if (typeof ack === 'function') ack({ ok: false, error: RATE_LIMITED });
      });
    },
  };
}
