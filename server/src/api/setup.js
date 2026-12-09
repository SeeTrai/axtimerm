// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { hashPassword } from '../auth/password.js';
import { sessionCookie, sessionStore, USER_SESSION_TTL_MS } from '../auth/sessions.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { usersRepo } from '../db/repos/users.js';
import { HttpError } from './errors.js';
import { meFor } from './me.js';
import { SetupSchema } from './schemas/auth.js';
import { parseBody } from './validate.js';

/**
 * First-run setup: create the first club and the owner account, then log them in.
 * Only allowed while there are no users at all.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {() => string[]} deps.getLanUrls
 * @returns {import('express').Router}
 */
export function setupRouter({ db, getLanUrls }) {
  const router = Router();
  const users = usersRepo(db);
  const clubs = clubsRepo(db);
  const sessions = sessionStore(db);
  const audit = auditRepo(db);

  router.get('/setup/status', (_req, res) => {
    res.json({ needsSetup: users.count() === 0 });
  });

  router.post('/setup', async (req, res) => {
    if (users.count() > 0) throw new HttpError('conflict', 'This install is already set up');
    const { club, admin } = parseBody(SetupSchema, req.body);
    // Hash before the transaction: scrypt is async and transactions must be synchronous.
    const passwordHash = await hashPassword(admin.password);

    const { user, token, session } = db.transaction(() => {
      // Checked again inside the write lock, so two browsers can't both finish setup.
      if (users.count() > 0) throw new HttpError('conflict', 'This install is already set up');
      const createdClub = clubs.create({ name: club.name, shortName: club.shortName });
      const owner = users.create({
        clubId: null,
        username: admin.username,
        passwordHash,
        role: 'owner',
        displayName: admin.displayName || null,
        email: admin.email || null,
      });
      audit.record({
        actor: owner.username,
        clubId: createdClub.id,
        action: 'setup.complete',
        detail: { club: createdClub.shortName },
      });
      const started = sessions.create({
        userId: owner.id,
        role: 'owner',
        clubId: null,
        userAgent: req.get('user-agent') ?? null,
      });
      return { user: owner, ...started, club: createdClub };
    });

    res.setHeader('Set-Cookie', sessionCookie(token, USER_SESSION_TTL_MS));
    res.status(201).json({
      me: meFor({ session, user, role: 'owner', clubId: null, eventId: null }),
      club: clubs.getByShortName(club.shortName),
      urls: getLanUrls(),
    });
  });

  return router;
}
