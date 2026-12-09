// SPDX-License-Identifier: AGPL-3.0-only
import { HttpError } from '../api/errors.js';
import { usersRepo } from '../db/repos/users.js';
import { workerPinsRepo } from '../db/repos/workerPins.js';
import { can } from './permissions.js';
import { SESSION_COOKIE, sessionCookie, sessionStore } from './sessions.js';

/**
 * What a request knows about who sent it.
 * @typedef {object} Auth
 * @property {import('./sessions.js').Session} session
 * @property {import('../db/repos/users.js').User | null} user Null for event worker sessions.
 * @property {string} role
 * @property {number | null} clubId
 * @property {number | null} eventId
 */

/**
 * The request's auth, set by `loadSession`, or null when nobody is logged in.
 * @param {import('express').Request} req
 * @returns {Auth | null}
 */
export function authOf(req) {
  return /** @type {any} */ (req).auth ?? null;
}

/**
 * Read one cookie from the Cookie header (no dependency needed for one cookie).
 * @param {string | undefined} header
 * @param {string} name
 * @returns {string | null}
 */
export function readCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Middleware: look up the session cookie and set `req.auth` (null when absent, expired, or the
 * user was disabled or deleted, in which case the session is removed).
 * @param {import('../db/sqlite.js').Db} db
 * @returns {import('express').RequestHandler}
 */
export function loadSession(db) {
  const resolve = authResolver(db);
  return (req, res, next) => {
    const auth = resolve(req.headers.cookie);
    // The cookie slides with the session, or an active user would lose it 14 days after logging
    // in. Routes that set their own cookie (login, logout) replace this header.
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (auth?.session.renewed && token) {
      res.setHeader('Set-Cookie', sessionCookie(token, auth.session.expiresAt - db.clock()));
    }
    /** @type {any} */ (req).auth = auth;
    next();
  };
}

/**
 * Turn a Cookie header into who is asking (or null). Shared by HTTP requests and socket joins.
 * A session whose user was disabled or deleted is removed.
 * @param {import('../db/sqlite.js').Db} db
 * @returns {(cookieHeader: string | undefined, options?: { touch?: boolean }) => Auth | null}
 *   `touch: false` checks the session without sliding its expiry.
 */
export function authResolver(db) {
  const sessions = sessionStore(db);
  const users = usersRepo(db);
  const pins = workerPinsRepo(db);
  return (cookieHeader, options) => {
    const session = sessions.load(readCookie(cookieHeader, SESSION_COOKIE), options);
    if (!session) return null;
    // A PIN login holds only while its PIN still exists for that event and role (P3.7): a new
    // PIN, a removed one or a deleted event ends it, even if a row was missed.
    if (session.workerPinId != null) {
      const pin = pins.getById(session.workerPinId);
      if (!pin || pin.eventId !== session.eventId || pin.role !== session.role) {
        sessions.destroy(session.id);
        return null;
      }
    }
    const user = session.userId == null ? null : users.getById(session.userId);
    if (session.userId != null && (!user || user.disabled)) {
      sessions.destroy(session.id);
      return null;
    }
    // A user's role and club come from the user record, so a demotion or a move to another club
    // takes effect on the next request. Worker sessions have no user; theirs come from the session.
    return {
      session,
      user,
      role: user ? user.role : session.role,
      clubId: user ? user.clubId : session.clubId,
      eventId: session.eventId,
    };
  };
}

/** Middleware: 401 unless someone is logged in. @type {import('express').RequestHandler} */
export function requireAuth(req, _res, next) {
  if (!authOf(req)) {
    next(new HttpError('unauthorized', 'Please log in'));
    return;
  }
  next();
}

/**
 * Middleware: 401 when not logged in, 403 without the permission. The club and event come from
 * `:clubId` / `:eventId` route params, or from `resolve` for routes like `/users/:id` whose club
 * is found from the record. `resolve` may throw an `HttpError` (for example not_found).
 *
 * @param {import('./permissions.js').Permission | import('./permissions.js').Permission[]} permission
 *   One permission, or a list of which any one is enough.
 * @param {{ resolve?: (req: import('express').Request) => { clubId?: number | null, eventId?: number | null } }} [options]
 * @returns {import('express').RequestHandler}
 */
export function requirePermission(permission, { resolve } = {}) {
  return (req, _res, next) => {
    const auth = authOf(req);
    if (!auth) {
      next(new HttpError('unauthorized', 'Please log in'));
      return;
    }
    let scope;
    try {
      scope = resolve ? resolve(req) : scopeFromParams(req.params);
      // An event alone doesn't say whose it is: without its club, a user of another club would
      // pass. Event routes must resolve the event's club; fail closed if one doesn't.
      if (scope.eventId != null && scope.clubId === undefined) {
        throw new Error(
          `requirePermission on ${req.route?.path ?? req.path} needs the event's club`,
        );
      }
    } catch (err) {
      next(err);
      return;
    }
    const wanted = Array.isArray(permission) ? permission : [permission];
    if (!wanted.some((perm) => can(auth, perm, scope))) {
      next(new HttpError('forbidden', 'You do not have permission to do that'));
      return;
    }
    next();
  };
}

/** @param {Record<string, unknown>} params */
function scopeFromParams(params) {
  /** @type {{ clubId?: number, eventId?: number }} */
  const scope = {};
  if (params.clubId !== undefined) scope.clubId = Number(params.clubId);
  if (params.eventId !== undefined) scope.eventId = Number(params.eventId);
  return scope;
}
