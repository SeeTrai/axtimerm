// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { can } from '../auth/permissions.js';
import { auditRepo } from '../db/repos/audit.js';
import { eventsRepo } from '../db/repos/events.js';
import { multiDayRepo } from '../db/repos/multiDay.js';
import { runGroupsRepo } from '../db/repos/runGroups.js';
import { carryOverService } from '../services/carryOver.js';
import { createCombiner } from '../services/combined.js';
import { HttpError } from './errors.js';
import { LinkDaySchema, NextDaySchema, UpdateMultiDaySchema } from './schemas/multiDay.js';
import { parseBody } from './validate.js';

/** The day after a YYYY-MM-DD date. @param {string} date */
export function nextDate(date) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Multi-day events (phase-14, P14.1): link events as days of one competition. Every route needs
 * `events.manage` on the event, and linking also on the earlier event.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {Pick<ReturnType<typeof import('../services/timing.js').createTimingService>, 'recombine' | 'publishResults'>} [deps.timing]
 *   Combines the days again after a change (phase-14 P14.4).
 * @returns {import('express').Router}
 */
export function multiDayRouter({ db, timing }) {
  const router = Router();
  const events = eventsRepo(db);
  const multiDay = multiDayRepo(db);
  const runGroups = runGroupsRepo(db);
  const audit = auditRepo(db);
  const carry = carryOverService(db);
  const combiner = createCombiner({ db });

  /** After the commit: combine the days again and send them the new results. @param {number | null | undefined} multiDayId */
  const recombine = (multiDayId) => {
    if (multiDayId !== null && multiDayId !== undefined) timing?.recombine(multiDayId);
  };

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

  const manageEvent = requirePermission('events.manage', {
    resolve: (req) => {
      const event = eventOf(req);
      return { clubId: event.clubId, eventId: event.id };
    },
  });

  /** @param {string} field @param {string} message */
  const invalid = (field, message) =>
    new HttpError('validation', 'Please check the highlighted fields', {
      fields: { [field]: message },
    });

  /** @param {import('../db/repos/events.js').Event} event */
  const withGroups = (event) => ({ ...event, runGroups: runGroups.list(event.id) });

  // Public, like the results sheet: the combined board of day 2 or later (phase-14 P14.5), with
  // the earlier days' drivers who didn't come back. `board` is null on day 1 and on other events.
  router.get('/events/:id/combined', (req, res) => {
    const event = events.getById(Number(req.params.id));
    if (!event) throw new HttpError('not_found', 'Event not found');
    res.json({ board: combiner.board(event) });
  });

  // Add next day: a new event with this day's setup, as the day after the last day.
  router.post('/events/:id/next-day', manageEvent, (req, res) => {
    const body = parseBody(NextDaySchema, req.body);
    const result = db.transaction(() => {
      const event = eventOf(req);
      let group = multiDay.getForEvent(event.id);
      const last = group?.days.at(-1);
      if (group && last && last.eventId !== event.id) {
        throw new HttpError(
          'conflict',
          `Add the next day from the last day, ${last.name} (day ${last.dayNumber})`,
        );
      }
      const date = body.date ?? nextDate(event.date);
      if (date <= event.date) throw invalid('date', 'Choose a date after this day');
      const groupName = group?.name ?? body.multiDayName ?? event.name;
      const dayNumber = (group?.days.length ?? 1) + 1;
      const created = events.create(
        {
          clubId: event.clubId,
          seasonId: event.seasonId,
          name: body.name ?? `${groupName} Day ${dayNumber}`,
          date,
          eventNumber: event.eventNumber,
          countsForPoints: event.countsForPoints,
          locationName: event.locationName,
          sessions: event.sessions,
          conePenaltyMs: event.conePenaltyMs,
          maxRunsPerDriver: event.maxRunsPerDriver,
          numberOfSplits: event.numberOfSplits,
          coneCounterMode: event.coneCounterMode,
          uniqueNumberPerClass: event.uniqueNumberPerClass,
          courseDesigner: event.courseDesigner,
        },
        runGroups.list(event.id).map((g) => ({ name: g.name, color: g.color, label: g.label })),
      );
      // Classes keep their run group, matched by the group's name.
      const newGroupIdByName = new Map(runGroups.list(created.id).map((g) => [g.name, g.id]));
      const oldNameById = new Map(runGroups.list(event.id).map((g) => [g.id, g.name]));
      runGroups.replaceClassGroups(
        created.id,
        runGroups.listClassGroups(event.id).flatMap((item) => {
          const groupId = newGroupIdByName.get(oldNameById.get(item.runGroupId) ?? '');
          return groupId === undefined ? [] : [{ className: item.className, runGroupId: groupId }];
        }),
      );
      if (!group) {
        group = multiDay.create({
          eventId: event.id,
          clubId: event.clubId,
          seasonId: event.seasonId,
          name: groupName,
        });
      }
      group = multiDay.appendDay(group.id, created.id);
      const day = /** @type {import('../db/repos/events.js').Event} */ (events.getById(created.id));
      const carried = body.carryEntries
        ? carry.carryOver(day, { keepPaid: body.keepPaid, keepTech: body.keepTech })
        : null;
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: created.id,
        action: 'event.next_day',
        detail: {
          fromEventId: event.id,
          multiDayId: group.id,
          dayNumber,
          carried: carried && { created: carried.created, skipped: carried.skipped.length },
        },
      });
      return { event: withGroups(day), multiDay: group, carried };
    });
    recombine(result.multiDay.id);
    res.status(201).json(result);
  });

  // Link this event as the next day after an earlier one (days made separately, or imported).
  router.post('/events/:id/multi-day', manageEvent, (req, res) => {
    const { previousEventId, multiDayName } = parseBody(LinkDaySchema, req.body);
    const result = db.transaction(() => {
      const event = eventOf(req);
      const previous = events.getById(previousEventId);
      if (!previous || previous.clubId !== event.clubId || previous.id === event.id) {
        throw invalid('previousEventId', 'Choose another event of this club');
      }
      if (!can(authOf(req), 'events.manage', { clubId: previous.clubId, eventId: previous.id })) {
        throw new HttpError('forbidden', 'You do not have permission to do that');
      }
      if (previous.seasonId !== event.seasonId) {
        throw invalid('previousEventId', 'Choose an event of the same season');
      }
      if (previous.date >= event.date) {
        throw invalid('previousEventId', 'Choose an event before this one');
      }
      if (event.multiDayId !== null) {
        throw new HttpError('conflict', 'This event is already a day of a multi-day event');
      }
      let group = multiDay.getForEvent(previous.id);
      const last = group?.days.at(-1);
      if (group && last && last.eventId !== previous.id) {
        throw invalid('previousEventId', `Choose the last day, ${last.name}`);
      }
      if (!group) {
        group = multiDay.create({
          eventId: previous.id,
          clubId: previous.clubId,
          seasonId: previous.seasonId,
          name: multiDayName ?? previous.name,
        });
      }
      group = multiDay.appendDay(group.id, event.id);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'event.multi_day.link',
        detail: { previousEventId: previous.id, multiDayId: group.id },
      });
      return { multiDay: group };
    });
    recombine(result.multiDay.id);
    res.json(result);
  });

  router.patch('/events/:id/multi-day', manageEvent, (req, res) => {
    const changes = parseBody(UpdateMultiDaySchema, req.body);
    const result = db.transaction(() => {
      const event = eventOf(req);
      const group = multiDay.getForEvent(event.id);
      if (!group) throw new HttpError('not_found', 'This event is not a day of a multi-day event');
      const updated = multiDay.update(group.id, changes);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'event.multi_day.update',
        detail: { multiDayId: group.id, ...changes },
      });
      return { multiDay: updated };
    });
    recombine(result.multiDay?.id);
    res.json(result);
  });

  // Unlink: the day's own results stay; the entry chain is bridged over it.
  router.delete('/events/:id/multi-day', manageEvent, (req, res) => {
    const result = db.transaction(() => {
      const event = eventOf(req);
      if (event.multiDayId === null) {
        throw new HttpError('not_found', 'This event is not a day of a multi-day event');
      }
      const dayIds = multiDay.getById(event.multiDayId)?.days.map((d) => d.eventId) ?? [];
      const { multiDayId, linksChanged } = multiDay.leave(event.id);
      const cleared = combiner.clearNonDays(dayIds);
      audit.record({
        actor: actorOf(req),
        clubId: event.clubId,
        eventId: event.id,
        action: 'event.multi_day.unlink',
        detail: { multiDayId: event.multiDayId, linksChanged },
      });
      return {
        multiDay: multiDayId === null ? null : multiDay.getById(multiDayId),
        linksChanged,
        // The day that left always gets a fresh snapshot, so its open pages drop the combined tabs.
        cleared: [...new Set([event.id, ...cleared])],
      };
    });
    const { cleared, ...body } = result;
    for (const id of cleared) timing?.publishResults(id);
    recombine(body.multiDay?.id);
    res.json(body);
  });

  return router;
}
