// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { generateTemporaryPassword, hashPassword } from '../auth/password.js';
import { sessionStore } from '../auth/sessions.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { usersRepo } from '../db/repos/users.js';
import { HttpError } from './errors.js';
import { CreateUserSchema, EmptyBodySchema, UpdateUserSchema } from './schemas/users.js';
import { parseBody } from './validate.js';

const LAST_ADMIN = 'A club needs at least one enabled Club Admin';

/**
 * Club user management (phase-01 P1.3). Everything needs `club.manage` in the user's club.
 * The owner account (no club) can't be changed through these routes.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @returns {import('express').Router}
 */
export function usersRouter({ db }) {
  const router = Router();
  const users = usersRepo(db);
  const clubs = clubsRepo(db);
  const sessions = sessionStore(db);
  const audit = auditRepo(db);

  /**
   * Find the target of a `/users/:id` route and give its club to the permission check.
   * @param {import('express').Request} req
   */
  function resolveUser(req) {
    const user = users.getById(Number(req.params.id));
    if (!user) throw new HttpError('not_found', 'User not found');
    if (user.clubId === null) {
      throw new HttpError('forbidden', 'The owner account can’t be changed here');
    }
    /** @type {any} */ (req).targetUser = user;
    return { clubId: user.clubId };
  }

  /** @param {import('express').Request} req @returns {import('../db/repos/users.js').User} */
  const targetOf = (req) => /** @type {any} */ (req).targetUser;

  /** @param {import('express').Request} req */
  function actorOf(req) {
    const auth = authOf(req);
    return auth?.user?.username ?? `worker:${auth?.role}`;
  }

  /**
   * Throw unless the club keeps an enabled Club Admin after `user` stops being one.
   * Call inside the transaction so two admins can't remove each other at once.
   * @param {import('../db/repos/users.js').User} user
   */
  function assertNotLastAdmin(user) {
    if (user.role !== 'club_admin' || user.disabled || user.clubId === null) return;
    if (users.countActiveWithRole(user.clubId, 'club_admin') <= 1) {
      throw new HttpError('conflict', LAST_ADMIN);
    }
  }

  router.get('/clubs/:clubId/users', requirePermission('club.manage'), (req, res) => {
    const club = clubs.getById(Number(req.params.clubId));
    if (!club) throw new HttpError('not_found', 'Club not found');
    res.json({ items: users.listForClub(club.id) });
  });

  router.post('/clubs/:clubId/users', requirePermission('club.manage'), async (req, res) => {
    const club = clubs.getById(Number(req.params.clubId));
    if (!club) throw new HttpError('not_found', 'Club not found');
    const body = parseBody(CreateUserSchema, req.body);
    const temporaryPassword = body.password ? null : generateTemporaryPassword();
    const passwordHash = await hashPassword(
      body.password ?? /** @type {string} */ (temporaryPassword),
    );

    const user = db.transaction(() => {
      if (users.findByUsername(club.id, body.username)) {
        throw new HttpError('conflict', 'That username is already taken in this club', {
          fields: { username: 'That username is already taken' },
        });
      }
      const created = users.create({
        clubId: club.id,
        username: body.username,
        passwordHash,
        role: body.role,
        displayName: body.displayName || null,
        email: body.email || null,
        mustChangePassword: temporaryPassword ? true : body.mustChangePassword,
      });
      audit.record({
        actor: actorOf(req),
        clubId: club.id,
        action: 'user.create',
        detail: { userId: created.id, username: created.username, role: created.role },
      });
      return created;
    });
    res.status(201).json(temporaryPassword ? { user, temporaryPassword } : { user });
  });

  router.patch(
    '/users/:id',
    requirePermission('club.manage', { resolve: resolveUser }),
    (req, res) => {
      const changes = parseBody(UpdateUserSchema, req.body);
      const self = authOf(req)?.user?.id;

      const user = db.transaction(() => {
        // Re-read inside the write lock; the copy from the permission check may be stale.
        const before = users.getById(targetOf(req).id);
        if (!before) throw new HttpError('not_found', 'User not found');
        const roleChanges = changes.role !== undefined && changes.role !== before.role;
        const disabling = changes.disabled === true && !before.disabled;
        if (before.id === self && (roleChanges || disabling)) {
          throw new HttpError('conflict', 'You can’t change your own role or disable yourself');
        }
        if (roleChanges || disabling) assertNotLastAdmin(before);

        const after = /** @type {import('../db/repos/users.js').User} */ (
          users.update(before.id, {
            role: changes.role,
            displayName:
              changes.displayName === undefined ? undefined : changes.displayName || null,
            email: changes.email === undefined ? undefined : changes.email || null,
            disabled: changes.disabled,
          })
        );
        // Sessions carry the role they were created with, so a new role or a disabled account
        // means logging in again.
        if (roleChanges || disabling) sessions.destroyForUser(before.id);
        audit.record({
          actor: actorOf(req),
          clubId: before.clubId,
          action: 'user.update',
          detail: { userId: before.id, changes },
        });
        return after;
      });
      res.json({ user });
    },
  );

  router.post(
    '/users/:id/reset-password',
    requirePermission('club.manage', { resolve: resolveUser }),
    async (req, res) => {
      parseBody(EmptyBodySchema, req.body);
      const target = targetOf(req);
      if (target.id === authOf(req)?.user?.id) {
        throw new HttpError('conflict', 'Use “Change password” for your own account');
      }
      const storedBefore = users.getPasswordHash(target.id);
      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);
      db.transaction(() => {
        // Hashing yields to other requests. Only write if this is still the same account: same
        // club and username, and nobody changed its password meanwhile (an id freed by a delete
        // could otherwise belong to someone else by now).
        const current = users.getById(target.id);
        if (
          !current ||
          current.clubId !== target.clubId ||
          current.username !== target.username ||
          users.getPasswordHash(target.id) !== storedBefore
        ) {
          throw new HttpError('conflict', 'This account changed meanwhile. Reload and try again.');
        }
        users.setPasswordHash(target.id, passwordHash, { mustChangePassword: true });
        sessions.destroyForUser(target.id);
        audit.record({
          actor: actorOf(req),
          clubId: target.clubId,
          action: 'user.password.reset',
          detail: { userId: target.id },
        });
      });
      res.json({ temporaryPassword });
    },
  );

  router.delete(
    '/users/:id',
    requirePermission('club.manage', { resolve: resolveUser }),
    (req, res) => {
      parseBody(EmptyBodySchema, req.body);
      const target = targetOf(req);
      if (target.id === authOf(req)?.user?.id) {
        throw new HttpError('conflict', 'You can’t delete your own account');
      }
      db.transaction(() => {
        const current = users.getById(target.id);
        if (!current) throw new HttpError('not_found', 'User not found');
        assertNotLastAdmin(current);
        users.remove(current.id); // sessions go with it (ON DELETE CASCADE)
        audit.record({
          actor: actorOf(req),
          clubId: current.clubId,
          action: 'user.delete',
          detail: { userId: current.id, username: current.username },
        });
      });
      res.status(204).end();
    },
  );

  return router;
}
