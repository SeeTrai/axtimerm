// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { pointsTablesRepo } from '../db/repos/pointsTables.js';
import { seasonClassesRepo } from '../db/repos/seasonClasses.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import { classPreset, listClassPresets } from '../domain/classes/presets.js';
import { normalizeClassList, validateClasses } from '../domain/classes/validate.js';
import { createPointsService } from '../services/points.js';
import { HttpError } from './errors.js';
import {
  CreateSeasonSchema,
  PointsTablesSchema,
  ReplaceClassesSchema,
  UpdateSeasonSchema,
} from './schemas/seasons.js';
import { NoBodySchema } from './schemas/timing.js';
import { parseBody } from './validate.js';

/** @param {number} year */
const yearTaken = (year) => `The club already has a ${year} season`;

/**
 * Seasons, their class lists and points tables (phase-02 P2.2). Reads are public because results
 * pages need them; changes need `club.manage` in the season's club.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/timing.js').createTimingService>} [deps.timing]
 *   Needed for the season recalculation, which rescores each event through it.
 * @returns {import('express').Router}
 */
export function seasonsRouter({ db, timing }) {
  const router = Router();
  const clubs = clubsRepo(db);
  const seasons = seasonsRepo(db);
  const classes = seasonClassesRepo(db);
  const points = pointsTablesRepo(db);
  const audit = auditRepo(db);
  const events = eventsRepo(db);

  /** @param {import('express').Request} req */
  const actorOf = (req) => {
    const auth = authOf(req);
    return auth?.user?.username ?? `worker:${auth?.role}`;
  };

  /** @param {import('express').Request} req */
  function seasonOf(req) {
    const season = seasons.getById(Number(req.params.id));
    if (!season) throw new HttpError('not_found', 'Season not found');
    return season;
  }

  // Permission check for `/seasons/:id` routes: the club comes from the season.
  const manageSeason = requirePermission('club.manage', {
    resolve: (req) => ({ clubId: seasonOf(req).clubId }),
  });

  /** @param {number} clubId @param {number} year @param {number} [exceptId] */
  function assertYearFree(clubId, year, exceptId) {
    const existing = seasons.getByYear(clubId, year);
    if (existing && existing.id !== exceptId) {
      throw new HttpError('conflict', yearTaken(year), { fields: { year: yearTaken(year) } });
    }
  }

  router.get('/clubs/:clubId/seasons', (req, res) => {
    const clubId = Number(req.params.clubId);
    if (!clubs.getById(clubId)) throw new HttpError('not_found', 'Club not found');
    res.json({ items: seasons.listByClub(clubId) });
  });

  router.post('/clubs/:clubId/seasons', requirePermission('club.manage'), (req, res) => {
    const body = parseBody(CreateSeasonSchema, req.body);
    const clubId = Number(req.params.clubId);
    const club = clubs.getById(clubId);
    if (!club) throw new HttpError('not_found', 'Club not found');
    const presetClasses = body.preset === undefined ? null : classPreset(body.preset);
    if (body.preset !== undefined && !presetClasses) {
      throw new HttpError('validation', 'Please check the highlighted fields', {
        fields: { preset: 'Unknown class preset' },
      });
    }
    const season = db.transaction(() => {
      assertYearFree(clubId, body.year);
      let created;
      if (body.copyFromSeasonId !== undefined) {
        const source = seasons.getById(body.copyFromSeasonId);
        if (!source || source.clubId !== clubId) {
          throw new HttpError('validation', 'Please check the highlighted fields', {
            fields: { copyFromSeasonId: 'Choose one of this club’s seasons' },
          });
        }
        created = seasons.copyFrom(source.id, body.year);
      } else {
        created = seasons.create({
          clubId,
          year: body.year,
          conePenaltyMs: club.defaultConePenaltyMs,
        });
        if (presetClasses) classes.replaceAll(created.id, presetClasses);
      }
      audit.record({
        actor: actorOf(req),
        clubId,
        action: 'season.create',
        detail: { year: body.year, copyFromSeasonId: body.copyFromSeasonId, preset: body.preset },
      });
      return created;
    });
    res.status(201).json({ season });
  });

  router.get('/seasons/:id', (req, res) => {
    res.json({ season: seasonOf(req) });
  });

  router.patch('/seasons/:id', manageSeason, (req, res) => {
    const changes = parseBody(UpdateSeasonSchema, req.body);
    const season = db.transaction(() => {
      const current = seasonOf(req);
      if (changes.year !== undefined) assertYearFree(current.clubId, changes.year, current.id);
      const updated = seasons.update(current.id, changes);
      audit.record({
        actor: actorOf(req),
        clubId: current.clubId,
        action: 'season.update',
        detail: { seasonId: current.id, ...changes },
      });
      return updated;
    });
    res.json({ season });
  });

  // Rescores every event of the season and recounts member totals (phase-07 P7.2), for after
  // a change to the season's points tables or settings.
  router.post('/seasons/:id/recalc', manageSeason, (req, res) => {
    parseBody(NoBodySchema, req.body);
    const season = seasonOf(req);
    if (!timing) throw new HttpError('internal', 'Timing is not running');
    const done = /** @type {{ events: number, settled: number, members: number }} */ (
      createPointsService({ db }).recalcSeason(season.id, { timing, actor: actorOf(req) })
    );
    audit.record({
      actor: actorOf(req),
      clubId: season.clubId,
      action: 'season.recalc',
      detail: { seasonId: season.id, ...done },
    });
    res.json(done);
  });

  // A season with events can't be deleted: the events' results depend on its classes.
  router.delete('/seasons/:id', manageSeason, (req, res) => {
    db.transaction(() => {
      const season = seasonOf(req);
      const eventCount = events.countBySeason(season.id);
      if (eventCount > 0) {
        throw new HttpError(
          'conflict',
          `The ${season.year} season has ${eventCount === 1 ? '1 event' : `${eventCount} events`}; delete them first`,
        );
      }
      seasons.remove(season.id);
      audit.record({
        actor: actorOf(req),
        clubId: season.clubId,
        action: 'season.delete',
        detail: { seasonId: season.id, year: season.year },
      });
    });
    res.status(204).end();
  });

  router.get('/seasons/:id/classes', (req, res) => {
    res.json({ items: classes.list(seasonOf(req).id) });
  });

  router.put('/seasons/:id/classes', manageSeason, (req, res) => {
    const list = normalizeClassList(parseBody(ReplaceClassesSchema, req.body).classes);
    const problems = validateClasses(list);
    if (problems.length > 0) {
      /** @type {Record<string, string>} */
      const fields = {};
      for (const { index, field, message } of problems)
        fields[`classes.${index}.${field}`] ??= message;
      throw new HttpError('validation', 'Please check the highlighted classes', { fields });
    }
    const items = db.transaction(() => {
      const season = seasonOf(req);
      const saved = classes.replaceAll(season.id, list);
      audit.record({
        actor: actorOf(req),
        clubId: season.clubId,
        action: 'season.classes.replace',
        detail: { seasonId: season.id, count: saved.length },
      });
      return saved;
    });
    res.json({ items });
  });

  router.get('/seasons/:id/points-tables', (req, res) => {
    res.json({ pointsTables: points.get(seasonOf(req).id) });
  });

  router.put('/seasons/:id/points-tables', manageSeason, (req, res) => {
    const body = parseBody(PointsTablesSchema, req.body);
    const pointsTables = db.transaction(() => {
      const season = seasonOf(req);
      const saved = points.replace(season.id, body);
      audit.record({
        actor: actorOf(req),
        clubId: season.clubId,
        action: 'season.points.replace',
        detail: { seasonId: season.id, ...saved },
      });
      return saved;
    });
    res.json({ pointsTables });
  });

  router.get('/class-presets', requirePermission('club.manage'), (_req, res) => {
    res.json({ items: listClassPresets() });
  });

  return router;
}
