// SPDX-License-Identifier: AGPL-3.0-only

// MotorsportReg integration (phase-11 P11.1): a club admin turns it on with the club's MSR login,
// checks it, and turns it off. The password is only ever written, never sent back.
//
// Paused (Chris, 2026-12-09): nobody has tried it against a real MSR account, and MSR's API may
// have changed since rm was written, so every MSR route answers 503 unless `msrEnabled` is set.
// Only the status reads stay open, so club settings and the registration import can show the
// MSR cards greyed out.

import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { MsrError } from '../integrations/msr/client.js';
import { HttpError } from './errors.js';
import { MsrEntriesSchema, MsrLoginSchema } from './schemas/msr.js';
import { NoBodySchema } from './schemas/timing.js';
import { parseBody } from './validate.js';

export const MSR_PAUSED_MESSAGE =
  'MotorsportReg import is turned off until it has been checked against the current MotorsportReg API.';

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {import('../integrations/msr/index.js').MsrIntegration} deps.msr
 * @param {boolean} [deps.enabled] False (the default) blocks every MSR route but the status reads.
 */
export function msrRouter({ db, msr, enabled = false }) {
  const router = Router();
  /** @param {string[]} statusReads Paths (under the mount) that stay open for GET. */
  const paused =
    (statusReads) =>
    /** @type {import('express').RequestHandler} */
    (req, _res, next) => {
      if (enabled || (req.method === 'GET' && statusReads.includes(req.path))) return next();
      throw new HttpError('conflict', MSR_PAUSED_MESSAGE, { status: 503 });
    };
  // Every MSR path, including the event and member imports, so none can be reached by API.
  router.use('/clubs/:clubId/msr', paused(['/', '/available']));
  router.use('/events/:eventId/msr', paused(['/']));
  const clubs = clubsRepo(db);
  const events = eventsRepo(db);
  const audit = auditRepo(db);

  /** @param {import('express').Request} req */
  function clubOf(req) {
    const club = clubs.getById(Number(req.params.clubId));
    if (!club) throw new HttpError('not_found', 'Club not found');
    return club;
  }
  const onClub = requirePermission('club.manage', {
    resolve: (req) => ({ clubId: clubOf(req).id }),
  });
  /** @param {import('express').Request} req */
  const actorOf = (req) => authOf(req)?.user?.username ?? 'unknown';

  router.get('/clubs/:clubId/msr', onClub, (req, res) => {
    res.json({ msr: msr.status(clubOf(req).id), enabled });
  });

  router.put('/clubs/:clubId/msr', onClub, (req, res) => {
    const login = parseBody(MsrLoginSchema, req.body);
    const club = clubOf(req);
    const wasOn = msr.status(club.id).on;
    let saved;
    try {
      saved = msr.save(club.id, login);
    } catch (err) {
      if (err instanceof MsrError) throw new HttpError('conflict', err.message);
      throw err;
    }
    if (!saved) {
      throw new HttpError('validation', 'Please check the highlighted fields', {
        fields: { password: 'Enter the MotorsportReg password' },
      });
    }
    audit.record({
      actor: actorOf(req),
      clubId: club.id,
      action: wasOn ? 'msr.login.change' : 'msr.on',
    });
    res.json({ msr: msr.status(club.id) });
  });

  router.delete('/clubs/:clubId/msr', onClub, (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const club = clubOf(req);
    if (msr.turnOff(club.id)) {
      audit.record({ actor: actorOf(req), clubId: club.id, action: 'msr.off' });
    }
    res.json({ msr: msr.status(club.id) });
  });

  // Signs in and reads the organization's calendar: the login works if that does.
  router.post('/clubs/:clubId/msr/test', onClub, async (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const club = clubOf(req);
    if (!msr.status(club.id).on) {
      throw new HttpError('conflict', 'Turn MotorsportReg on first.');
    }
    try {
      const events = await msr.listEvents(club.id);
      // Only an event still to come is "next": between seasons the calendar may hold only past ones.
      res.json({ ok: true, events: events.length, next: events.find((e) => e.upcoming) ?? null });
    } catch (err) {
      if (!(err instanceof MsrError)) throw err;
      res.json({ ok: false, message: err.message });
    }
  });

  // Importing members (P11.3): for whoever may import members.
  const onClubMembers = requirePermission('members.manage', {
    resolve: (req) => ({ clubId: clubOf(req).id }),
  });

  // Whether the member import offers MotorsportReg at all.
  router.get('/clubs/:clubId/msr/available', onClubMembers, (req, res) => {
    res.json({ on: msr.status(clubOf(req).id).on, enabled });
  });

  router.post('/clubs/:clubId/msr/members', onClubMembers, async (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const club = clubOf(req);
    requireOn(club.id);
    try {
      res.json(await msr.fetchMembers(club.id));
    } catch (err) {
      throw msrFailed(err);
    }
  });

  // Importing an event's registrations (P11.2): for whoever may import registrations.
  /** @param {import('express').Request} req */
  function eventOf(req) {
    const event = events.getById(Number(req.params.id));
    if (!event) throw new HttpError('not_found', 'Event not found');
    return event;
  }
  const onEvent = requirePermission('registration.manage', {
    resolve: (req) => {
      const event = eventOf(req);
      return { clubId: event.clubId, eventId: event.id };
    },
  });
  /** @param {unknown} err */
  function msrFailed(err) {
    if (!(err instanceof MsrError)) return err;
    return new HttpError('conflict', err.message, { status: 502 });
  }
  /** @param {number} clubId */
  function requireOn(clubId) {
    if (!msr.status(clubId).on) {
      throw new HttpError('conflict', 'MotorsportReg is not turned on for this club.');
    }
  }

  // Whether the registration import offers MotorsportReg at all.
  router.get('/events/:id/msr', onEvent, (req, res) => {
    res.json({ on: msr.status(eventOf(req).clubId).on, enabled });
  });

  router.get('/events/:id/msr/events', onEvent, async (req, res) => {
    const event = eventOf(req);
    requireOn(event.clubId);
    try {
      res.json({ events: await msr.listEvents(event.clubId) });
    } catch (err) {
      throw msrFailed(err);
    }
  });

  router.post('/events/:id/msr/entries', onEvent, async (req, res) => {
    const { msrEventId } = parseBody(MsrEntriesSchema, req.body);
    const event = eventOf(req);
    requireOn(event.clubId);
    try {
      res.json(await msr.fetchEntries(event.clubId, msrEventId));
    } catch (err) {
      throw msrFailed(err);
    }
  });

  return router;
}
