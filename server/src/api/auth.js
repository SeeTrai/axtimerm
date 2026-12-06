// SPDX-License-Identifier: GPL-3.0-only
import { Router } from 'express';
import { authOf, requireAuth } from '../auth/middleware.js';
import { hashPassword, needsRehash, verifyPassword } from '../auth/password.js';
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
 * @param {import('../log.js').Logger} deps.log
 * @returns {import('express').Router}
 */
export function authRouter({ db, throttle, log }) {
  const router = Router();
  const users = usersRepo(db);
  const clubs = clubsRepo(db);
  const sessions = sessionStore(db);
  const audit = auditRepo(db);
  // Verified against when the username doesn't exist, so a wrong username takes as long as a
  // wrong password and doesn't reveal which usernames exist.
  const dummyHash = hashPassword('not a real password');

  router.post('/auth/login', async (req, res) => {
    const { username, password, clubShort } = parseBody(LoginSchema, req.body);
    const key = `${req.ip}|${username.toLowerCase()}`;
    const gate = throttle.check(key);
    if (!gate.allowed) {
      const seconds = Math.ceil(gate.retryAfterMs / 1000);
      res.setHeader('Retry-After', String(seconds));
      throw new HttpError('unauthorized', `Too many failed attempts. Try again in ${seconds} s.`, {
        status: 429,
      });
    }

    let user;
    if (clubShort) {
      const club = clubs.getByShortName(clubShort);
      user = club
        ? (users.findByUsername(club.id, username) ?? users.findByUsername(null, username))
        : null;
    } else {
      const matches = users.listByUsername(username);
      const owner = matches.find((u) => u.clubId === null);
      if (owner) user = owner;
      else if (matches.length === 1) user = matches[0];
      else if (matches.length > 1) {
        throw new HttpError('validation', 'That username exists in more than one club', {
          fields: { clubShort: 'Enter your club’s short name' },
        });
      }
    }

    const stored = user ? users.getPasswordHash(user.id) : null;
    const ok = await verifyPassword(password, stored ?? (await dummyHash));
    if (!user || !stored || !ok || user.disabled) {
      throttle.fail(key);
      log.info('Failed login', { username, ip: req.ip });
      throw new HttpError('unauthorized', BAD_LOGIN);
    }
    throttle.succeed(key);

    if (needsRehash(stored))
      users.setPasswordHash(user.id, await hashPassword(password), {
        mustChangePassword: user.mustChangePassword,
      });

    const { token, session } = sessions.create({
      userId: user.id,
      role: user.role,
      clubId: user.clubId,
      userAgent: req.get('user-agent') ?? null,
    });
    audit.record({ actor: user.username, clubId: user.clubId, action: 'auth.login' });
    res.setHeader('Set-Cookie', sessionCookie(token, USER_SESSION_TTL_MS));
    res.json(meFor({ session, user, role: user.role, clubId: user.clubId, eventId: null }));
  });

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
    if (!(await verifyPassword(currentPassword, users.getPasswordHash(auth.user.id)))) {
      throw new HttpError('validation', 'Please check the highlighted fields', {
        fields: { currentPassword: 'That isn’t your current password' },
      });
    }
    const hash = await hashPassword(newPassword);
    const userId = auth.user.id;
    db.transaction(() => {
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
