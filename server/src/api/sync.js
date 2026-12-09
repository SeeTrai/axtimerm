// SPDX-License-Identifier: GPL-3.0-only

// Live results sync (phase-10 P10.3): publish, pause or resend an event, see how its sync is
// doing, and set a club's key. The key is a secret: it is only ever written, never sent back.

import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { HttpError } from './errors.js';
import { ClubKeySchema, SyncActionSchema } from './schemas/sync.js';
import { NoBodySchema } from './schemas/timing.js';
import { parseBody } from './validate.js';

/**
 * An event's live sync, in one word for the status line, with what it is based on.
 * - `off`: not published. `paused`: published, but changes aren't being sent.
 * - `no_key`: the club has no key yet. `up_to_date`: everything went out.
 * - `waiting`: changes are waiting and the server answers. `offline`: the server can't be reached.
 * - `error`: the server refused (bad key, bad data).
 * @param {{
 *   state: import('../db/repos/sync.js').SyncState | null,
 *   pending: number,
 *   hasKey: boolean,
 *   sender: import('../services/syncSender.js').SenderStatus,
 * }} input
 */
export function syncStatusOf({ state, pending, hasKey, sender }) {
  const base = {
    published: state !== null,
    enabled: state?.enabled ?? false,
    pending,
    needsFull: state?.needsFull ?? false,
    liveUrl: state?.liveUrl ?? null,
    lastSentAt: state?.lastSentAt ?? null,
    error: state?.lastError ?? null,
  };
  if (!state) return { status: 'off', ...base };
  if (!state.enabled) return { status: 'paused', ...base };
  if (!hasKey) return { status: 'no_key', ...base };
  const waiting = pending > 0 || state.needsFull;
  if (!waiting) return { status: 'up_to_date', ...base, error: null };
  if (state.lastError) return { status: sender.state === 'offline' ? 'offline' : 'error', ...base };
  return { status: 'waiting', ...base };
}

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/sync.js').createSync>} deps.sync
 * @param {ReturnType<typeof import('../services/syncSender.js').createSyncSender>} deps.sender
 * @param {ReturnType<typeof import('../services/syncSender.js').liveClient>} deps.client
 * @param {string} deps.liveUrl
 */
export function syncRouter({ db, sync, sender, client, liveUrl }) {
  const router = Router();
  const events = eventsRepo(db);
  const clubs = clubsRepo(db);
  const audit = auditRepo(db);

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
  const onEvent = requirePermission('results.publish', {
    resolve: (req) => {
      const event = eventOf(req);
      return { clubId: event.clubId, eventId: event.id };
    },
  });
  /** @param {import('express').Request} req */
  function clubOf(req) {
    const club = clubs.getById(Number(req.params.clubId));
    if (!club) throw new HttpError('not_found', 'Club not found');
    return club;
  }
  const onClub = requirePermission('club.manage', {
    resolve: (req) => ({ clubId: clubOf(req).id }),
  });

  /** @param {import('../db/repos/events.js').Event} event */
  const statusOf = (event) =>
    syncStatusOf({
      state: sync.state(event.id),
      pending: sync.pendingCounts().get(event.id) ?? 0,
      hasKey: sync.clubKey(event.clubId) !== null,
      sender: sender.status(),
    });

  router.get('/events/:id/sync', onEvent, (req, res) => {
    res.json({ sync: statusOf(eventOf(req)) });
  });

  router.post('/events/:id/sync', onEvent, (req, res) => {
    const { action } = parseBody(SyncActionSchema, req.body);
    const event = eventOf(req);
    if (action === 'publish') {
      sync.publish(event.id);
    } else if (action === 'pause') {
      if (!sync.state(event.id)) throw new HttpError('conflict', 'This event is not published.');
      sync.pause(event.id);
    } else {
      if (!sync.state(event.id)?.enabled) {
        throw new HttpError('conflict', 'Publish the event first.');
      }
      sync.resync(event.id);
    }
    audit.record({
      actor: actorOf(req),
      clubId: event.clubId,
      eventId: event.id,
      action: `sync.${action}`,
    });
    if (action !== 'pause') sender.kick();
    res.json({ sync: statusOf(event) });
  });

  router.get('/clubs/:clubId/sync', onClub, (req, res) => {
    const club = clubOf(req);
    res.json({ hasKey: sync.clubKey(club.id) !== null, server: new URL(liveUrl).host });
  });

  router.put('/clubs/:clubId/sync', onClub, (req, res) => {
    const { key } = parseBody(ClubKeySchema, req.body);
    const club = clubOf(req);
    sync.setClubKey(club.id, key);
    audit.record({
      actor: actorOf(req),
      clubId: club.id,
      action: key ? 'sync.key.set' : 'sync.key.remove',
    });
    if (key) sender.kick();
    res.json({ hasKey: key !== null, server: new URL(liveUrl).host });
  });

  // Asks the live server which club the saved key belongs to.
  router.post('/clubs/:clubId/sync/test', onClub, async (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const key = sync.clubKey(clubOf(req).id);
    if (!key) throw new HttpError('conflict', 'Enter the club key first.');
    try {
      const hello = await client.hello(key);
      res.json({ ok: true, club: hello?.club ?? null });
    } catch (err) {
      res.json({ ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  });

  return router;
}
