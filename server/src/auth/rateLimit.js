// SPDX-License-Identifier: AGPL-3.0-only
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { HttpError } from '../api/errors.js';
import {
  DEFAULT_REQUESTS_PER_MINUTE,
  DEFAULT_SESSION_REQUESTS_PER_MINUTE,
  DEFAULT_SOCKETS_PER_ADDRESS,
} from '../config.js';
import { authOf } from './middleware.js';

/**
 * Every limit, as numbers. 0 turns one off.
 * @typedef {object} Limits
 * @property {number} anonymous API requests a minute per address from anyone not logged in.
 * @property {number} session API requests a minute per login session (staff and volunteers).
 * @property {number} logins Login and PIN tries a minute per address.
 * @property {number} socketsPerAddress Realtime connections open at once per address.
 * @property {number} socketConnectsPerMinute New realtime connections a minute per address.
 * @property {number} socketJoinsPerMinute Stream joins a minute one realtime connection may send.
 */

/**
 * Login and PIN tries per minute from one address, counted whether they work or not. Each try
 * runs scrypt, the costliest thing a request can make RM do, so a flood of them with made-up
 * names would slow the whole server down. A person logging volunteers in at the registration
 * desk makes a few a minute. The login throttle (`throttle.js`) separately locks out guessing at
 * one name or role.
 */
export const LOGINS_PER_MINUTE = 10;

/**
 * Stream joins per minute one realtime connection may send. Clients only join and leave streams
 * and ask the time over it (state changes go through HTTP), and a screen joins a few streams when
 * it opens, so even someone flicking between screens stays well under this. Each join can cost a
 * full snapshot of the event's results, which is what a flood would aim at.
 */
export const SOCKET_JOINS_PER_MINUTE = 120;

/**
 * The limits for a config. `rateLimit: 0` is the one switch that turns every limit off (the
 * load-test bench and the e2e server, whose traffic all comes from one address).
 * @param {{ rateLimit?: number, sessionRateLimit?: number, socketsPerAddress?: number }} [config]
 * @returns {Limits}
 */
export function limitsOf({
  rateLimit = DEFAULT_REQUESTS_PER_MINUTE,
  sessionRateLimit = DEFAULT_SESSION_REQUESTS_PER_MINUTE,
  socketsPerAddress = DEFAULT_SOCKETS_PER_ADDRESS,
} = {}) {
  const on = rateLimit > 0;
  return {
    anonymous: rateLimit,
    session: on ? sessionRateLimit : 0,
    logins: on ? LOGINS_PER_MINUTE : 0,
    socketsPerAddress: on ? socketsPerAddress : 0,
    // New connections a minute: twice the number that may be open, so every device behind one
    // address can drop and reconnect twice a minute, and one setting covers a shared router.
    socketConnectsPerMinute: on ? socketsPerAddress * 2 : 0,
    socketJoinsPerMinute: on ? SOCKET_JOINS_PER_MINUTE : 0,
  };
}

const MINUTE = 60_000;

/**
 * An address as a key. Whole addresses, IPv6 included: on a club's network every phone has an
 * address in the same IPv6 /64, so grouping by subnet (the library's default) would make them
 * all one client.
 * @param {string | undefined} ip
 */
export function addressKey(ip) {
  return ipKeyGenerator(ip ?? '', false);
}

/**
 * Settings both limiters share. RM is reached directly, never through a proxy, so a client's
 * X-Forwarded-For header is ignored (`trust proxy` is off) and not worth a warning in the log.
 * @param {string} message
 * @param {import('../api/errors.js').ErrorCode} code
 */
function options(message, code) {
  return /** @type {const} */ ({
    windowMs: MINUTE,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    /** @type {import('express').RequestHandler} */
    handler: (_req, _res, next) => next(new HttpError(code, message, { status: 429 })),
  });
}

/**
 * Middleware: limits requests to the API, so one device can't flood the server on race day.
 * Anyone not logged in is counted per address; staff and event-day volunteers per login session,
 * with a much higher limit than any person or screen reaches (the Time Keeper sends a few
 * requests a minute, and timer hardware doesn't use HTTP at all). Mount it after `loadSession`.
 * @param {Pick<Limits, 'anonymous' | 'session'>} limits
 * @returns {import('express').RequestHandler}
 */
export function apiRateLimit({ anonymous, session }) {
  return rateLimit({
    ...options('Too many requests from this device. Wait a minute and try again.', 'conflict'),
    limit: (req) => (authOf(req) ? session : anonymous),
    keyGenerator: (req) => {
      const auth = authOf(req);
      return auth ? `session:${auth.session.id}` : `address:${ipKeyGenerator(req.ip ?? '', false)}`;
    },
    skip: (req) => (authOf(req) ? session : anonymous) === 0,
  });
}

/**
 * Middleware for the login and worker PIN routes: limits tries per address, logged in or not.
 * @param {Pick<Limits, 'logins'>} limits
 * @returns {import('express').RequestHandler}
 */
export function loginRateLimit({ logins }) {
  return rateLimit({
    ...options(
      'Too many login attempts from this device. Wait a minute and try again.',
      'unauthorized',
    ),
    limit: logins,
    keyGenerator: (req) => ipKeyGenerator(req.ip ?? '', false),
    skip: () => logins === 0,
  });
}
