// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { can } from '../auth/permissions.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { multiDayRepo } from '../db/repos/multiDay.js';
import { participantsRepo } from '../db/repos/participants.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';
import { seasonsRepo } from '../db/repos/seasons.js';
import { sessionsRepo } from '../db/repos/sessions.js';
import { createCombiner } from '../services/combined.js';
import { SETTLED } from '../services/timing.js';
import { HttpError } from './errors.js';
import {
  CreateEventSchema,
  GoLiveSchema,
  ListEventsQuerySchema,
  ReplaceRunGroupsSchema,
  SessionSchema,
  UpdateEventSchema,
} from './schemas/events.js';
import { parseBody } from './validate.js';

/** Largest course map file. */
export const MAX_COURSE_MAP_BYTES = 10 * 1024 * 1024;

/**
 * File types a course map may be, recognised by their first bytes (never by the name or the
 * Content-Type the client sends). No SVG: it can carry scripts.
 */
const COURSE_MAP_TYPES = [
  {
    ext: 'png',
    type: 'image/png',
    test: (/** @type {Buffer} */ b) =>
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    ext: 'jpg',
    type: 'image/jpeg',
    test: (/** @type {Buffer} */ b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    ext: 'webp',
    type: 'image/webp',
    test: (/** @type {Buffer} */ b) =>
      b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  },
  {
    ext: 'pdf',
    type: 'application/pdf',
    test: (/** @type {Buffer} */ b) => b.toString('latin1', 0, 5) === '%PDF-',
  },
];

/**
 * Events (phase-03 P3.1). Event lists and details are public (results pages need them); changes
 * need `events.manage` in the event's club, and switching the running session `timing.manage`.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {string} deps.uploadsDir Folder for uploaded files, inside the data folder.
 * @param {{ publishResults: (eventId: number) => void, recombine: (multiDayId: number) => unknown }} [deps.timing]
 *   Refreshes public results viewers after a run group change (they show group names and colors),
 *   and combines a multi-day event again when one of its days is deleted.
 * @returns {import('express').Router}
 */
export function eventsRouter({ db, uploadsDir, timing }) {
  const router = Router();
  const clubs = clubsRepo(db);
  const seasons = seasonsRepo(db);
  const events = eventsRepo(db);
  const runGroups = runGroupsRepo(db);
  const audit = auditRepo(db);
  const sessionRows = sessionsRepo(db);
  const participants = participantsRepo(db);
  const multiDay = multiDayRepo(db);
  const combiner = createCombiner({ db });

  /** @param {import('express').Request} req */
  const actorOf = (req) => {
    const auth = authOf(req);
    return auth?.user?.username ?? `worker:${auth?.role}`;
  };

  /** @param {import('express').Request} req */
  function eventOf(req) {
    const event = events.getById(Number(req.params.id));
    if (!event) throw new HttpError('not_found', 'Event not found');
    return event;
  }

  /** @param {import('../auth/permissions.js').Permission} permission */
  const onEvent = (permission) =>
    requirePermission(permission, {
      resolve: (req) => {
        const event = eventOf(req);
        return { clubId: event.clubId, eventId: event.id };
      },
    });
  const manageEvent = onEvent('events.manage');

  /** @param {number} clubId @param {number} seasonId */
  function seasonOfClub(clubId, seasonId) {
    const season = seasons.getById(seasonId);
    if (!season || season.clubId !== clubId) {
      throw new HttpError('validation', 'Please check the highlighted fields', {
        fields: { seasonId: 'Choose one of this club’s seasons' },
      });
    }
    return season;
  }

  /** @param {import('../db/repos/events.js').Event} event */
  const withGroups = (event) => ({ ...event, runGroups: runGroups.list(event.id) });

  router.get('/clubs/:clubId/events', (req, res) => {
    const clubId = Number(req.params.clubId);
    if (!clubs.getById(clubId)) throw new HttpError('not_found', 'Club not found');
    const { seasonId } = parseBody(ListEventsQuerySchema, req.query);
    res.json({ items: events.listByClub(clubId, { seasonId }) });
  });

  router.post('/clubs/:clubId/events', requirePermission('events.manage'), (req, res) => {
    const { runGroups: groups, seasonId, ...settings } = parseBody(CreateEventSchema, req.body);
    const clubId = Number(req.params.clubId);
    const club = clubs.getById(clubId);
    if (!club) throw new HttpError('not_found', 'Club not found');
    const event = db.transaction(() => {
      const season = seasonOfClub(clubId, seasonId);
      // Defaults come from the season (cone penalty) and the club (car numbers).
      const created = events.create(
        {
          clubId,
          seasonId: season.id,
          ...settings,
          conePenaltyMs: settings.conePenaltyMs ?? season.conePenaltyMs,
          uniqueNumberPerClass: settings.uniqueNumberPerClass ?? club.uniqueNumberPerClass,
        },
        groups,
      );
      audit.record({
        actor: actorOf(req),
        clubId,
        eventId: created.id,
        action: 'event.create',
        detail: { name: created.name, date: created.date },
      });
      return created;
    });
    res.status(201).json({ event: withGroups(event) });
  });

  router.get('/events/:id', (req, res) => {
    const event = eventOf(req);
    res.json({
      event: withGroups(event),
      counts: participants.countsByEvent(event.id),
      multiDay: event.multiDayId === null ? null : multiDay.getById(event.multiDayId),
    });
  });

  router.patch('/events/:id', manageEvent, (req, res) => {
    const changes = parseBody(UpdateEventSchema, req.body);
    const event = db.transaction(() => {
      const current = eventOf(req);
      if (changes.seasonId !== undefined) seasonOfClub(current.clubId, changes.seasonId);
      // The days of a multi-day event share a season and stay in date order (phase-14).
      const group = current.multiDayId === null ? null : multiDay.getById(current.multiDayId);
      if (group) {
        if (changes.seasonId !== undefined && changes.seasonId !== current.seasonId) {
          throw new HttpError('validation', 'Please check the highlighted fields', {
            fields: { seasonId: `Unlink it from ${group.name} to move it to another season` },
          });
        }
        if (changes.date !== undefined) {
          const i = group.days.findIndex((d) => d.eventId === current.id);
          const before = group.days[i - 1];
          const after = group.days[i + 1];
          if ((before && changes.date <= before.date) || (after && changes.date >= after.date)) {
            throw new HttpError('validation', 'Please check the highlighted fields', {
              fields: { date: `Keep the days of ${group.name} in order` },
            });
          }
        }
      }
      if (changes.sessions !== undefined && changes.sessions < current.currentSession) {
        throw new HttpError('validation', 'Please check the highlighted fields', {
          fields: { sessions: `Session ${current.currentSession} is running now` },
        });
      }
      const updated = /** @type {import('../db/repos/events.js').Event} */ (
        events.update(current.id, changes)
      );
      audit.record({
        actor: actorOf(req),
        clubId: current.clubId,
        eventId: current.id,
        action: 'event.update',
        detail: changes,
      });
      return updated;
    });
    res.json({ event: withGroups(event) });
  });

  // rm had a confirm page; here the caller repeats the event's name.
  router.delete('/events/:id', manageEvent, (req, res) => {
    const event = eventOf(req);
    if (String(req.query.confirm ?? '').trim() !== event.name) {
      throw new HttpError('validation', 'Type the event’s name to delete it', {
        fields: { confirm: 'Type the event’s name to delete it' },
      });
    }
    const mapPath = events.courseMapPath(event.id);
    const { multiDayId, cleared } = db.transaction(() => {
      // A day of a multi-day event leaves it first, so the entry chain is bridged over it.
      const dayIds = event.multiDayId
        ? (multiDay.getById(event.multiDayId)?.days.map((d) => d.eventId) ?? [])
        : [];
      const left = multiDay.leave(event.id);
      events.remove(event.id);
      // Worker PIN logins for this event end with it; the sessions table has no foreign key to
      // events, and a new event could get the same id.
      sessionRows.removeForEvent(event.id);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        action: 'event.delete',
        detail: { eventId: event.id, name: event.name, date: event.date },
      });
      const others = dayIds.filter((id) => id !== event.id);
      return { multiDayId: left.multiDayId, cleared: combiner.clearNonDays(others) };
    });
    for (const id of cleared) timing?.publishResults(id);
    if (multiDayId !== null) timing?.recombine(multiDayId);
    if (mapPath)
      rmSync(path.join(uploadsDir, path.dirname(mapPath)), { recursive: true, force: true });
    res.status(204).end();
  });

  router.put('/events/:id/run-groups', manageEvent, (req, res) => {
    const { runGroups: groups } = parseBody(ReplaceRunGroupsSchema, req.body);
    const items = db.transaction(() => {
      const event = eventOf(req);
      const saved = runGroups.replaceAll(event.id, groups);
      // The running group may have been removed.
      if (
        event.currentRunGroupId !== null &&
        !saved.some((g) => g.id === event.currentRunGroupId)
      ) {
        events.setSession(event.id, event.currentSession, null);
      }
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'event.run_groups.replace',
        detail: { names: saved.map((g) => g.name) },
      });
      return saved;
    });
    timing?.publishResults(Number(req.params.id));
    res.json({ items });
  });

  // Hardware and the manual timer feed the live event. Only one per install (rm-findings.md §2).
  router.post('/events/:id/live', manageEvent, (req, res) => {
    const { replace } = parseBody(GoLiveSchema, req.body);
    const event = db.transaction(() => {
      const current = eventOf(req);
      // A timer's finishes would be refused, so it must not become the event they go to.
      if (current.resultsSettled) throw new HttpError('conflict', SETTLED);
      const live = events.getLive();
      if (live && live.id !== current.id) {
        const auth = /** @type {import('../auth/middleware.js').Auth} */ (authOf(req));
        const mayEnd = can(auth, 'events.manage', { clubId: live.clubId, eventId: live.id });
        if (!replace || !mayEnd) {
          throw new HttpError(
            'conflict',
            mayEnd
              ? `${live.name} is live now. Make this event live instead?`
              : `${live.name} is live now; it has to end first`,
            { fields: { liveEventId: String(live.id), canReplace: mayEnd ? 'yes' : 'no' } },
          );
        }
      }
      const updated = /** @type {import('../db/repos/events.js').Event} */ (
        events.setLive(current.id)
      );
      audit.record({
        actor: actorOf(req),
        clubId: current.clubId,
        eventId: current.id,
        action: 'event.live',
        detail: { replacedEventId: live && live.id !== current.id ? live.id : null },
      });
      return updated;
    });
    res.json({ event: withGroups(event) });
  });

  router.delete('/events/:id/live', manageEvent, (req, res) => {
    const event = db.transaction(() => {
      const current = eventOf(req);
      const updated = /** @type {import('../db/repos/events.js').Event} */ (
        events.endLive(current.id)
      );
      audit.record({
        actor: actorOf(req),
        clubId: current.clubId,
        eventId: current.id,
        action: 'event.live.end',
      });
      return updated;
    });
    res.json({ event: withGroups(event) });
  });

  // rm's `changesession`: which session and run group is on course now.
  router.post('/events/:id/session', onEvent('timing.manage'), (req, res) => {
    const { session, runGroupId } = parseBody(SessionSchema, req.body);
    const event = db.transaction(() => {
      const current = eventOf(req);
      /** @type {Record<string, string>} */
      const fields = {};
      if (session > current.sessions)
        fields.session = `This event has ${current.sessions} sessions`;
      if (runGroupId !== null && !runGroups.list(current.id).some((g) => g.id === runGroupId)) {
        fields.runGroupId = 'Choose one of this event’s run groups';
      }
      if (Object.keys(fields).length > 0) {
        throw new HttpError('validation', 'Please check the highlighted fields', { fields });
      }
      const updated = /** @type {import('../db/repos/events.js').Event} */ (
        events.setSession(current.id, session, runGroupId)
      );
      audit.record({
        actor: actorOf(req),
        clubId: current.clubId,
        eventId: current.id,
        action: 'event.session',
        detail: { session, runGroupId },
      });
      return updated;
    });
    res.json({ event: withGroups(event) });
  });

  // The course map is sent as the raw file. Browsers only send this cross-site after a CORS
  // preflight we never allow, because of the X-AXTime-Upload header (see requireJsonWrites).
  router.post(
    '/events/:id/course-map',
    manageEvent,
    express.raw({ type: () => true, limit: MAX_COURSE_MAP_BYTES }),
    (req, res) => {
      // Check again now that the body is in: while it uploaded, the event could have been deleted
      // and its id reused by another club's event.
      const event = eventOf(req);
      if (!can(authOf(req), 'events.manage', { clubId: event.clubId, eventId: event.id })) {
        throw new HttpError('forbidden', 'You do not have permission to do that');
      }
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const kind = COURSE_MAP_TYPES.find((t) => t.test(body));
      if (!kind) {
        throw new HttpError('validation', 'Choose a PNG, JPEG, WebP or PDF file', {
          fields: { file: 'Choose a PNG, JPEG, WebP or PDF file' },
        });
      }
      // A new generated name in the event's own folder (the client's file name is never used),
      // so the old map stays until the new one is saved, and is only removed after the commit.
      const relative = ['events', String(event.id), `course-map-${randomUUID()}.${kind.ext}`].join(
        '/',
      );
      const file = path.join(uploadsDir, ...relative.split('/'));
      mkdirSync(path.dirname(file), { recursive: true });
      /** @type {string | null} */
      let previous = null;
      try {
        writeFileSync(file, body);
        db.transaction(() => {
          const current = events.getById(event.id);
          if (!current || current.clubId !== event.clubId) {
            throw new HttpError('not_found', 'Event not found');
          }
          previous = events.courseMapPath(event.id);
          events.setCourseMapPath(event.id, relative);
          audit.record({
            actor: actorOf(req),
            clubId: event.clubId,
            eventId: event.id,
            action: 'event.course_map.upload',
            detail: { type: kind.type, bytes: body.length },
          });
        });
      } catch (err) {
        rmSync(file, { force: true });
        throw err;
      }
      if (previous && previous !== relative) {
        rmSync(path.join(uploadsDir, ...String(previous).split('/')), { force: true });
      }
      res.status(201).json({ event: withGroups(/** @type {any} */ (events.getById(event.id))) });
    },
  );

  router.get('/events/:id/course-map', (req, res) => {
    const event = eventOf(req);
    const relative = events.courseMapPath(event.id);
    if (!relative) throw new HttpError('not_found', 'This event has no course map');
    const kind = COURSE_MAP_TYPES.find((t) => relative.endsWith(`.${t.ext}`));
    res.setHeader('Content-Type', kind?.type ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Content-Disposition', `inline; filename="course-map.${kind?.ext ?? 'bin'}"`);
    res.sendFile(path.join(uploadsDir, relative));
  });

  router.delete('/events/:id/course-map', manageEvent, (req, res) => {
    const event = eventOf(req);
    db.transaction(() => {
      events.setCourseMapPath(event.id, null);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'event.course_map.delete',
      });
    });
    rmSync(path.join(uploadsDir, 'events', String(event.id)), { recursive: true, force: true });
    res.status(204).end();
  });

  return router;
}
