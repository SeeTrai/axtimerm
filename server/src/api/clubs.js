// SPDX-License-Identifier: GPL-3.0-only
import { Router } from 'express';
import { clubsRepo } from '../db/repos/clubs.js';

/**
 * Club routes. For now only the public list (name and short name), which the web app uses to
 * turn `/c/:clubShort` into a club id. P1.4 adds creating and editing clubs.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @returns {import('express').Router}
 */
export function clubsRouter({ db }) {
  const router = Router();
  const clubs = clubsRepo(db);

  router.get('/clubs', (_req, res) => {
    res.json({
      items: clubs.list().map(({ id, name, shortName }) => ({ id, name, shortName })),
    });
  });

  return router;
}
