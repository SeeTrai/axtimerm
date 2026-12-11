// SPDX-License-Identifier: AGPL-3.0-only
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../api/errors.js';
import { DEFAULT_REQUESTS_PER_MINUTE } from '../config.js';
import { authOf } from './middleware.js';

/**
 * Login and PIN tries per minute from one address, counted whether they work or not. Each try
 * runs scrypt, the costliest thing a request can make RM do, so a flood of them with made-up
 * names would slow the whole server down. The login throttle (`throttle.js`) separately locks out
 * guessing at one name or role.
 */
export const LOGINS_PER_MINUTE = 30;

const MINUTE = 60_000;

/**
 * Settings both limiters share. Keys are whole addresses, IPv6 included: on a club's network
 * every phone has an address in the same IPv6 /64, so grouping by subnet (the library's default)
 * would make them all one client. RM is reached directly, never through a proxy, so a client's
 * X-Forwarded-For header is ignored (`trust proxy` is off) and not worth a warning in the log.
 * @param {number} limit
 * @param {string} message
 * @param {import('../api/errors.js').ErrorCode} code
 */
function options(limit, message, code) {
  return /** @type {const} */ ({
    windowMs: MINUTE,
    limit,
    ipv6Subnet: false,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    /** @type {import('express').RequestHandler} */
    handler: (_req, _res, next) => next(new HttpError(code, message, { status: 429 })),
  });
}

/**
 * Middleware: limits requests to the API from anyone not logged in, so one device can't flood the
 * server on race day. Staff
 * and event-day volunteers are never limited, so timing, registration and the queue can't be
 * slowed by it; mount it after `loadSession`.
 * @param {object} [settings]
 * @param {number} [settings.perMinute] 0 turns it off.
 * @returns {import('express').RequestHandler}
 */
export function apiRateLimit({ perMinute = DEFAULT_REQUESTS_PER_MINUTE } = {}) {
  return rateLimit({
    ...options(
      perMinute,
      'Too many requests from this device. Wait a minute and try again.',
      'conflict',
    ),
    skip: (req) => perMinute === 0 || authOf(req) !== null,
  });
}

/**
 * Middleware for the login and worker PIN routes: limits tries per address, logged in or not.
 * @param {object} [settings]
 * @param {number} [settings.perMinute] 0 turns it off.
 * @returns {import('express').RequestHandler}
 */
export function loginRateLimit({ perMinute = LOGINS_PER_MINUTE } = {}) {
  return rateLimit({
    ...options(
      perMinute,
      'Too many login attempts from this device. Wait a minute and try again.',
      'unauthorized',
    ),
    skip: () => perMinute === 0,
  });
}
