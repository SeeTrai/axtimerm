// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { normalizeStations, stationsOf } from '../domain/workers/stations.js';
import { HttpError } from './errors.js';
import { CreateClubSchema, UpdateClubSchema } from './schemas/clubs.js';
import { parseBody } from './validate.js';

/**
 * A club for its settings page, with the worker stations in use (its own list or the standard one).
 * @param {import('../db/repos/clubs.js').Club} club
 */
const withStations = (club) => ({ ...club, workerStations: stationsOf(club) });

const SHORT_NAME_TAKEN = 'Another club already uses this short name';

/**
 * Clubs (phase-01 P1.4): a public list for the chooser, creating clubs (owner only) and club
 * settings (`club.manage`).
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @returns {import('express').Router}
 */
export function clubsRouter({ db }) {
  const router = Router();
  const clubs = clubsRepo(db);
  const audit = auditRepo(db);

  /** @param {import('express').Request} req */
  const actorOf = (req) => {
    const auth = authOf(req);
    return auth?.user?.username ?? `worker:${auth?.role}`;
  };

  /** @param {string} shortName @param {number} [exceptId] */
  function assertShortNameFree(shortName, exceptId) {
    const existing = clubs.getByShortName(shortName);
    if (existing && existing.id !== exceptId) {
      throw new HttpError('conflict', SHORT_NAME_TAKEN, {
        fields: { shortName: SHORT_NAME_TAKEN },
      });
    }
  }

  // Public: the club chooser and `/c/:clubShort` URLs need it before anyone logs in.
  router.get('/clubs', (_req, res) => {
    res.json({
      items: clubs.list().map(({ id, name, shortName }) => ({ id, name, shortName })),
    });
  });

  router.post('/clubs', requirePermission('clubs.create'), (req, res) => {
    const body = parseBody(CreateClubSchema, req.body);
    const club = db.transaction(() => {
      assertShortNameFree(body.shortName);
      const created = clubs.create(body);
      audit.record({
        actor: actorOf(req),
        clubId: created.id,
        action: 'club.create',
        detail: { shortName: created.shortName },
      });
      return created;
    });
    res.status(201).json({ club });
  });

  router.get('/clubs/:clubId', requirePermission('club.manage'), (req, res) => {
    const club = clubs.getById(Number(req.params.clubId));
    if (!club) throw new HttpError('not_found', 'Club not found');
    res.json({ club: withStations(club) });
  });

  router.patch('/clubs/:clubId', requirePermission('club.manage'), (req, res) => {
    const changes = parseBody(UpdateClubSchema, req.body);
    const club = db.transaction(() => {
      const id = Number(req.params.clubId);
      if (!clubs.getById(id)) throw new HttpError('not_found', 'Club not found');
      if (changes.shortName !== undefined) assertShortNameFree(changes.shortName, id);
      const { workerStations, ...fields } = changes;
      const updated = clubs.update(id, {
        ...fields,
        settings: {
          workerStations:
            workerStations === undefined ? undefined : normalizeStations(workerStations),
        },
      });
      audit.record({ actor: actorOf(req), clubId: id, action: 'club.update', detail: changes });
      return /** @type {import('../db/repos/clubs.js').Club} */ (updated);
    });
    res.json({ club: withStations(club) });
  });

  return router;
}
