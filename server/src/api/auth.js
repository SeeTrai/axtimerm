// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requireAuth } from '../auth/middleware.js';
import { hashPassword, needsRehash, verifyPassword } from '../auth/password.js';
import { limitsOf, loginRateLimit } from '../auth/rateLimit.js';
import {
  clearSessionCookie,
  sessionCookie,
  sessionStore,
  USER_SESSION_TTL_MS,
} from '../auth/sessions.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { usersRepo } from '../db/repos/users.js';
import { HttpError } from './errors.js';
import { meFor } from './me.js';
import { ChangePasswordSchema, LoginSchema } from './schemas/auth.js';
import { parseBody } from './validate.js';

const BAD_LOGIN = 'Wrong username or password';

/**
 * Login, logout, who-am-I and change password.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../auth/throttle.js').createLoginThrottle>} deps.throttle
 * @param {import('express').RequestHandler} [deps.loginLimit] Tries per address
 *   (`auth/rateLimit.js`), shared by every login route.
 * @param {import('../log.js').Logger} deps.log
 * @returns {import('express').Router}
 */
export function authRouter({ db, throttle, loginLimit = loginRateLimit(limitsOf()), log }) {
  const router = Router();
  const users = usersRepo(db);
  const clubs = clubsRepo(db);
  const sessions = sessionStore(db);
  const audit = auditRepo(db);
  // Verified against when the username doesn't exist, so a wrong username takes as long as a
  // wrong password and doesn't reveal which usernames exist.
  const dummyHash = hashPassword('not a real password');

  router.post('/auth/login', loginLimit, async (req, res) => {
    const { username, password, clubShort } = parseBody(LoginSchema, req.body);
    const key = `${req.ip}|${username.toLowerCase()}`;
    const gate = throttle.reserve(key);
    if ('retryAfterMs' in gate) {
      const seconds = Math.ceil(gate.retryAfterMs / 1000);
      res.setHeader('Retry-After', String(seconds));
      throw new HttpError('unauthorized', `Too many failed attempts. Try again in ${seconds} s.`, {
        status: 429,
      });
    }
    try {
      await login(req, res, { username, password, clubShort, key });
    } finally {
      throttle.release(key);
    }
  });

  /**
   * @param {import('express').Request} req
   * @param {import('express').Response} res
   * @param {{ username: string, password: string, clubShort?: string, key: string }} attempt
   */
  async function login(req, res, { username, password, clubShort, key }) {
    // Who this could be. With a club, that club's user (or the owner); without one, everyone
    // with the username, and the password decides. The owner and a club user can share a
    // username, so picking the owner first would lock the club user out.
    /** @type {import('../db/repos/users.js').User[]} */
    let candidates;
    if (clubShort) {
      const club = clubs.getByShortName(clubShort);
      const found = club
        ? (users.findByUsername(club.id, username) ?? users.findByUsername(null, username))
        : null;
      candidates = found ? [found] : [];
    } else {
      candidates = users.listByUsername(username);
    }

    /** @type {{ user: import('../db/repos/users.js').User, stored: string }[]} */
    const matches = [];
    for (const candidate of candidates) {
      const stored = users.getPasswordHash(candidate.id);
      if (stored && !candidate.disabled && (await verifyPassword(password, stored))) {
        matches.push({ user: candidate, stored });
      }
    }
    if (candidates.length === 0) await verifyPassword(password, await dummyHash);
    if (matches.length > 1) {
      throw new HttpError('validation', 'That username exists in more than one club', {
        fields: { clubShort: 'Enter your club’s short name' },
      });
    }
    const [match] = matches;
    if (!match) {
      throttle.fail(key);
      log.info('Failed login', { username, ip: req.ip });
      throw new HttpError('unauthorized', BAD_LOGIN);
    }
    throttle.succeed(key);

    const rehash = needsRehash(match.stored) ? await hashPassword(password) : null;
    // Hashing takes a moment: if the password was changed (or the user disabled) meanwhile,
    // this login used the old password and must not undo that change or outlive it.
    const { user, session, token } = db.transaction(() => {
      const current = users.getById(match.user.id);
      if (!current || current.disabled || users.getPasswordHash(current.id) !== match.stored) {
        throw new HttpError('unauthorized', BAD_LOGIN);
      }
      if (rehash) {
        users.setPasswordHash(current.id, rehash, {
          mustChangePassword: current.mustChangePassword,
        });
      }
      const created = sessions.create({
        userId: current.id,
        role: current.role,
        clubId: current.clubId,
        userAgent: req.get('user-agent') ?? null,
      });
      audit.record({ actor: current.username, clubId: current.clubId, action: 'auth.login' });
      return { user: current, ...created };
    });
    res.setHeader('Set-Cookie', sessionCookie(token, USER_SESSION_TTL_MS));
    res.json(meFor({ session, user, role: user.role, clubId: user.clubId, eventId: null }));
  }

  router.post('/auth/logout', (req, res) => {
    const auth = authOf(req);
    if (auth) sessions.destroy(auth.session.id);
    res.setHeader('Set-Cookie', clearSessionCookie());
    res.status(204).end();
  });

  router.get('/auth/me', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(meFor(authOf(req)));
  });

  router.post('/auth/password', requireAuth, async (req, res) => {
    const auth = /** @type {import('../auth/middleware.js').Auth} */ (authOf(req));
    if (!auth.user) throw new HttpError('forbidden', 'Event worker logins have no password');
    const { currentPassword, newPassword } = parseBody(ChangePasswordSchema, req.body);
    const stored = users.getPasswordHash(auth.user.id);
    if (!(await verifyPassword(currentPassword, stored))) {
      throw new HttpError('validation', 'Please check the highlighted fields', {
        fields: { currentPassword: 'That isn’t your current password' },
      });
    }
    const hash = await hashPassword(newPassword);
    const userId = auth.user.id;
    db.transaction(() => {
      // Changed somewhere else while this request was hashing: that change wins, and it has
      // already logged this browser out.
      if (users.getPasswordHash(userId) !== stored) {
        throw new HttpError(
          'conflict',
          'Your password was just changed somewhere else. Log in again.',
        );
      }
      users.setPasswordHash(userId, hash);
      // Anyone else using the old password is logged out; this browser stays logged in.
      sessions.destroyOthersForUser(userId, auth.session.id);
      audit.record({
        actor: auth.user?.username,
        clubId: auth.clubId,
        action: 'auth.password.change',
      });
    });
    const user = users.getById(userId);
    res.json(meFor({ ...auth, user }));
  });

  return router;
}
