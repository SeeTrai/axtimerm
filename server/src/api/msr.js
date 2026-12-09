// SPDX-License-Identifier: AGPL-3.0-only

// MotorsportReg integration (phase-11 P11.1): a club admin turns it on with the club's MSR login,
// checks it, and turns it off. The password is only ever written, never sent back.

import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { MsrError } from '../integrations/msr/client.js';
import { HttpError } from './errors.js';
import { MsrLoginSchema } from './schemas/msr.js';
import { NoBodySchema } from './schemas/timing.js';
import { parseBody } from './validate.js';

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {import('../integrations/msr/index.js').MsrIntegration} deps.msr
 */
export function msrRouter({ db, msr }) {
  const router = Router();
  const clubs = clubsRepo(db);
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
    res.json({ msr: msr.status(clubOf(req).id) });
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

  return router;
}
