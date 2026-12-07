// SPDX-License-Identifier: GPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { eventsRepo } from '../db/repos/events.js';
import { participantsRepo } from '../db/repos/participants.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';
import { seasonClassesRepo } from '../db/repos/seasonClasses.js';
import { planApplyClassRunGroups, runGroupCounts } from '../domain/classes/runGroups.js';
import { EVENTS, STREAMS } from '../realtime/events.js';
import { HttpError } from './errors.js';
import { ClassRunGroupsSchema } from './schemas/events.js';
import { parseBody } from './validate.js';

const VALIDATION = 'Please check the highlighted fields';

/**
 * "Run groups by class" (phase-03 P3.5). The same roles as rm's screen: anyone who runs
 * registration (`registration.manage`).
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {import('../realtime/hub.js').Hub} deps.hub
 * @returns {import('express').Router}
 */
export function classRunGroupsRouter({ db, hub }) {
  const router = Router();
  const events = eventsRepo(db);
  const participants = participantsRepo(db);
  const runGroups = runGroupsRepo(db);
  const seasonClasses = seasonClassesRepo(db);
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

  const onEvent = requirePermission('registration.manage', {
    resolve: (req) => {
      const event = eventOf(req);
      return { clubId: event.clubId, eventId: event.id };
    },
  });

  /** @param {import('../db/repos/events.js').Event} event */
  const state = (event) => ({
    items: runGroups.listClassGroups(event.id),
    runGroups: runGroups.list(event.id),
    classes: seasonClasses
      .list(event.seasonId)
      .map((c) => ({ name: c.name, paxClass: c.paxClass })),
    counts: runGroupCounts(participants.listByEvent(event.id)),
  });

  router.get('/events/:id/class-run-groups', onEvent, (req, res) => {
    res.json(state(eventOf(req)));
  });

  router.put('/events/:id/class-run-groups', onEvent, (req, res) => {
    const { items } = parseBody(ClassRunGroupsSchema, req.body);
    const result = db.transaction(() => {
      const event = eventOf(req);
      const classes = new Map(
        seasonClasses.list(event.seasonId).map((c) => [c.name.toLowerCase(), c.name]),
      );
      const groups = new Set(runGroups.list(event.id).map((g) => g.id));
      /** @type {Record<string, string>} */
      const fields = {};
      const cleaned = items.map((item, i) => {
        const name = classes.get(item.className.toLowerCase());
        if (!name) fields[`items.${i}.className`] = `${item.className} is not in this season`;
        else if (!groups.has(item.runGroupId))
          fields[`items.${i}.runGroupId`] = 'Choose one of this event’s run groups';
        return { className: name ?? item.className, runGroupId: item.runGroupId };
      });
      if (Object.keys(fields).length > 0) throw new HttpError('validation', VALIDATION, { fields });
      runGroups.replaceClassGroups(event.id, cleaned);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'event.class_run_groups.replace',
        detail: { count: cleaned.length },
      });
      return state(event);
    });
    res.json(result);
  });

  router.post('/events/:id/class-run-groups/apply', onEvent, (req, res) => {
    const { event, changed } = db.transaction(() => {
      const current = eventOf(req);
      const changes = planApplyClassRunGroups(
        participants.listByEvent(current.id),
        runGroups.listClassGroups(current.id),
      );
      for (const change of changes) {
        participants.update(change.id, { runGroupId: change.runGroupId });
      }
      audit.record({
        actor: actorOf(req),
        clubId: current.clubId,
        eventId: current.id,
        action: 'event.class_run_groups.apply',
        detail: { changed: changes.length },
      });
      return { event: current, changed: changes.length };
    });
    // One fresh snapshot instead of an upsert per entry, as the registration import does.
    if (changed > 0) {
      hub.publish(event.id, STREAMS.REG, EVENTS.REG_INIT, {
        items: participants.listByEvent(event.id),
      });
    }
    res.json({ changed, ...state(event) });
  });

  return router;
}
