// SPDX-License-Identifier: AGPL-3.0-only

// Live results sync (phase-10 P10.3): publish, pause or resend an event, see how its sync is
// doing, and set a club's key. The key is a secret: it is only ever written, never sent back.
// P10.7a adds linking a club to live.axti.me without copying the key: a pairing (RM polls for
// the key while someone approves it on live) or a connect code typed in from live.

import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { eventsRepo } from '../db/repos/events.js';
import { settingsRepo } from '../db/repos/settings.js';
import { LiveLinkError } from '../services/liveLink.js';
import { HttpError } from './errors.js';
import {
  ClubKeySchema,
  ConnectCodeSchema,
  PromptSchema,
  SyncActionSchema,
} from './schemas/sync.js';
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
 * }} input
 */
export function syncStatusOf({ state, pending, hasKey }) {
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
  // This event's own last failure: another club's trouble doesn't show here.
  if (state.lastError) return { status: state.lastErrorOffline ? 'offline' : 'error', ...base };
  return { status: 'waiting', ...base };
}

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/sync.js').createSync>} deps.sync
 * @param {ReturnType<typeof import('../services/syncSender.js').createSyncSender>} deps.sender
 * @param {ReturnType<typeof import('../services/syncSender.js').liveClient>} deps.client
 * @param {string} deps.liveUrl
 * @param {ReturnType<typeof import('../services/liveLink.js').createLiveLink>} [deps.link]
 *   Linking to live.axti.me (P10.7a); the link routes answer 404 without it.
 * @param {import('../install.js').Install} [deps.install] This computer, as live lists it.
 * @param {boolean} [deps.enabled] False when the config turns live.axti.me off on this computer:
 *   the club's live settings can be read but not changed, and nothing is sent.
 * @param {() => number | null} [deps.demoClubId] The demo club is never asked to go online.
 */
export function syncRouter({
  db,
  sync,
  sender,
  client,
  liveUrl,
  link,
  install,
  enabled = true,
  demoClubId = () => null,
}) {
  const router = Router();
  const events = eventsRepo(db);
  const clubs = clubsRepo(db);
  const audit = auditRepo(db);
  const settings = settingsRepo(db);
  /** Where "Don't ask again" for a club is kept (P10.7b). @param {number} clubId */
  const promptKey = (clubId) => `live.prompt.${clubId}`;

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

  /** @param {import('express').Request} req */
  function clubWrite(req) {
    const club = clubOf(req);
    if (!enabled) {
      throw new HttpError('conflict', 'Live results are turned off on this computer.', {
        status: 503,
      });
    }
    return club;
  }

  /** What the club settings card shows. The key itself is never in it. @param {number} clubId */
  const clubStatus = (clubId) => {
    const hasKey = sync.clubKey(clubId) !== null;
    const linkView = link?.view(clubId) ?? null;
    return {
      enabled,
      hasKey,
      server: new URL(liveUrl).host,
      club: sync.liveClub(clubId),
      install: install ? { name: install.name } : null,
      link: linkView,
      // The club home's "put your results online" banner (P10.7b): not for the demo club, not
      // once connected or under way, and not after "Don't ask again".
      prompt:
        enabled &&
        !hasKey &&
        // A pairing or code still going; an expired, refused or cancelled one asks again.
        !(linkView && (linkView.status === 'waiting' || linkView.status === 'review')) &&
        clubId !== demoClubId() &&
        settings.get(promptKey(clubId), null) !== 'hidden',
    };
  };

  router.get('/clubs/:clubId/sync', onClub, (req, res) => {
    res.json(clubStatus(clubOf(req).id));
  });

  router.put('/clubs/:clubId/sync', onClub, (req, res) => {
    const { key } = parseBody(ClubKeySchema, req.body);
    const club = clubWrite(req);
    // A key set or removed by hand ends any pairing or code under way, so its late answer can't
    // replace this choice.
    link?.cancel(club.id);
    sync.setClubKey(club.id, key);
    audit.record({
      actor: actorOf(req),
      clubId: club.id,
      action: key ? 'sync.key.set' : 'sync.key.remove',
    });
    if (key) sender.kick();
    res.json(clubStatus(club.id));
  });

  // Asks the live server which club the saved key belongs to.
  router.post('/clubs/:clubId/sync/test', onClub, async (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const club = clubWrite(req);
    const key = sync.clubKey(club.id);
    if (!key) throw new HttpError('conflict', 'Enter the club key first.');
    try {
      const hello = await client.hello(key);
      if (hello?.club && sync.clubKey(club.id) === key) {
        sync.setLiveClub(club.id, { name: hello.club.name, url: hello.club.url });
      }
      res.json({ ok: true, club: hello?.club ?? null });
    } catch (err) {
      res.json({ ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  });

  /** @returns {NonNullable<typeof link>} */
  function linkService() {
    if (!link) throw new HttpError('not_found', 'No such API endpoint');
    return link;
  }

  // Starts a pairing: live gives a code to approve on live.axti.me; RM polls for the key.
  router.post('/clubs/:clubId/sync/link', onClub, async (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const service = linkService();
    const club = clubWrite(req);
    const user = authOf(req)?.user;
    // Fills in live's sign-up form (Chris, 2026-12-09); live forgets it when the pairing ends.
    const contact = user?.email ? { name: user.displayName ?? '', email: user.email } : undefined;
    try {
      await service.startPairing(club.id, {
        club: { name: club.name, shortName: club.shortName },
        contact,
      });
      audit.record({ actor: actorOf(req), clubId: club.id, action: 'sync.link.start' });
      res.status(201).json(clubStatus(club.id));
    } catch (err) {
      if (err instanceof LiveLinkError)
        throw new HttpError('conflict', err.message, { status: 502 });
      throw err;
    }
  });

  // A connect code made on live.axti.me, for an RM that couldn't pair (no internet at the time).
  router.post('/clubs/:clubId/sync/link/code', onClub, async (req, res) => {
    const { code } = parseBody(ConnectCodeSchema, req.body);
    const service = linkService();
    const club = clubWrite(req);
    const actor = actorOf(req);
    audit.record({ actor, clubId: club.id, action: 'sync.link.code' });
    await service.saveCode(club.id, code, actor);
    res.json(clubStatus(club.id));
  });

  // Stops a pairing or a saved code.
  router.delete('/clubs/:clubId/sync/link', onClub, (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const service = linkService();
    const club = clubOf(req);
    if (service.cancel(club.id)) {
      audit.record({ actor: actorOf(req), clubId: club.id, action: 'sync.link.cancel' });
    }
    res.json(clubStatus(club.id));
  });

  // "Don't ask again" for the club home banner; club settings keep the card either way.
  router.put('/clubs/:clubId/sync/prompt', onClub, (req, res) => {
    const { hidden } = parseBody(PromptSchema, req.body);
    const club = clubOf(req);
    if (hidden) settings.set(promptKey(club.id), 'hidden');
    else settings.remove(promptKey(club.id));
    res.json(clubStatus(club.id));
  });

  // Disconnect: forget the key here and take this computer off the club's list on live. The
  // club's other computers keep working.
  router.post('/clubs/:clubId/sync/disconnect', onClub, async (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const service = linkService();
    const club = clubWrite(req);
    const { toldLive } = await service.disconnect(club.id);
    audit.record({
      actor: actorOf(req),
      clubId: club.id,
      action: 'sync.key.remove',
      detail: { disconnect: true, toldLive },
    });
    res.json({ ...clubStatus(club.id), toldLive });
  });

  return router;
}
