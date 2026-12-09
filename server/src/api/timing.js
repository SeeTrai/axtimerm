// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { eventsRepo } from '../db/repos/events.js';
import { runsRepo } from '../db/repos/runs.js';
import { timerEventsRepo } from '../db/repos/timerEvents.js';
import { HttpError } from './errors.js';
import {
  ConesSchema,
  EditRunSchema,
  FinishSchema,
  KeepTimesQuerySchema,
  MoveUpSchema,
  NoBodySchema,
  QueueAddSchema,
  QueueOrderSchema,
  RunsQuerySchema,
  StartSchema,
  SwapDriverSchema,
} from './schemas/timing.js';
import { parseBody } from './validate.js';

/**
 * The timing API (phase-04b P4B.3): the queue, times, cones and fixes. Every write goes through
 * the timing service, which checks the rules, rescores, audits and pushes the changes live; a
 * refused operation becomes a 404, 409 or 400 here.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/timing.js').createTimingService>} deps.timing
 * @returns {import('express').Router}
 */
export function timingRouter({ db, timing }) {
  const router = Router();
  const events = eventsRepo(db);
  const runs = runsRepo(db);
  const timerEvents = timerEventsRepo(db);
  const audit = auditRepo(db);

  /** @param {import('express').Request} req */
  const actorOf = (req) => {
    const auth = authOf(req);
    return auth?.user?.username ?? `worker:${auth?.role}`;
  };

  /** @param {number} id */
  function eventById(id) {
    const event = Number.isInteger(id) ? events.getById(id) : null;
    if (!event) throw new HttpError('not_found', 'Event not found');
    return event;
  }

  /** @param {import('express').Request} req */
  function runOf(req) {
    const id = Number(req.params.id);
    const run = Number.isInteger(id) ? runs.getById(id) : null;
    if (!run) throw new HttpError('not_found', 'Run not found');
    return run;
  }

  /** @param {import('../auth/permissions.js').Permission} permission */
  const onEvent = (permission) =>
    requirePermission(permission, {
      resolve: (req) => {
        const event = eventById(Number(req.params.id));
        return { clubId: event.clubId, eventId: event.id };
      },
    });
  /** @param {import('../auth/permissions.js').Permission} permission */
  const onRun = (permission) =>
    requirePermission(permission, {
      resolve: (req) => {
        const event = eventById(runOf(req).eventId);
        return { clubId: event.clubId, eventId: event.id };
      },
    });

  /**
   * Runs an operation and turns a refusal into an API error.
   * @param {import('express').Request} req
   * @param {number} eventId
   * @param {Parameters<typeof timing.apply>[1]} name
   * @param {object} args
   * @param {{ source?: import('../db/repos/timerEvents.js').TimerSource, stamp?: string | null }} [more]
   */
  function apply(req, eventId, name, args, more = {}) {
    const result = timing.apply(eventId, name, args, { actor: actorOf(req), ...more });
    if (result.ok === false) throw new HttpError(result.code, result.message);
    return result;
  }

  // --- Reading -----------------------------------------------------------------------------

  // Public, like the results sheet: no contact details on runs.
  router.get('/events/:id/runs', (req, res) => {
    const { status, limit, offset } = parseBody(RunsQuerySchema, req.query);
    const event = eventById(Number(req.params.id));
    // Paged in SQL: this public page must not read the whole event on the server that times it.
    const page = runs.listPage(event.id, { status, limit, offset });
    res.json({ items: page.items.map(({ eventId, ...run }) => run), total: page.total });
  });

  // Public too: one run for the run detail page.
  router.get('/runs/:id', (req, res) => {
    const id = Number(req.params.id);
    const run = Number.isInteger(id) ? runs.getFull(id) : null;
    if (!run) throw new HttpError('not_found', 'Run not found');
    res.json({ run });
  });

  router.get('/events/:id/timer-events', onEvent('timing.manage'), (req, res) => {
    const event = eventById(Number(req.params.id));
    res.json({ items: timerEvents.listByEvent(event.id) });
  });

  router.get('/events/:id/audit', onEvent('audit.view'), (req, res) => {
    const { limit, offset } = parseBody(RunsQuerySchema, { ...req.query, status: undefined });
    const event = eventById(Number(req.params.id));
    res.json(audit.listForEvent(event.id, { limit, offset }));
  });

  // --- The queue ---------------------------------------------------------------------------

  router.post('/events/:id/queue', onEvent('queue.manage'), (req, res) => {
    const body = parseBody(QueueAddSchema, req.body);
    const event = eventById(Number(req.params.id));
    const at = { session: event.currentSession, afterRunId: body.afterRunId };
    const result =
      'unknown' in body
        ? apply(req, event.id, 'queueAddUnknown', { ...at, runGroupId: event.currentRunGroupId })
        : apply(req, event.id, 'queueAdd', {
            ...at,
            ...('participantId' in body
              ? { participantId: body.participantId }
              : { carNumber: body.carNumber }),
          });
    res.status(201).json(result);
  });

  router.put('/events/:id/queue/order', onEvent('queue.manage'), (req, res) => {
    const { runIds, fromRunIds } = parseBody(QueueOrderSchema, req.body);
    res.json(apply(req, Number(req.params.id), 'queueReorder', { runIds, fromRunIds }));
  });

  router.delete('/runs/:id/queue', onRun('queue.manage'), (req, res) => {
    const run = runOf(req);
    res.json(apply(req, run.eventId, 'queueRemove', { runId: run.id }));
  });

  // --- Times (the manual timer and the Time Keeper) ----------------------------------------

  router.post('/events/:id/start', onEvent('timing.manage'), (req, res) => {
    const { stamp } = parseBody(StartSchema, req.body);
    const event = eventById(Number(req.params.id));
    const result = timing.start(event.id, { source: 'manual', stamp, actor: actorOf(req) });
    if (result.ok === false) throw new HttpError(result.code, result.message);
    res.json(result);
  });

  router.post('/events/:id/finish', onEvent('timing.manage'), (req, res) => {
    const { rawMs, splits, stamp } = parseBody(FinishSchema, req.body);
    const event = eventById(Number(req.params.id));
    const result = apply(
      req,
      event.id,
      'finishNext',
      { rawMs, splits },
      { source: 'manual', stamp: stamp ?? null },
    );
    // With nothing queued the time is kept as an unmatched timer event (raw times screen).
    res.json({
      ...result,
      warning: result.matchedRunId === null ? 'No car was queued; the time was kept.' : undefined,
    });
  });

  for (const [path, kind] of /** @type {const} */ ([
    ['reset-start', 'reset_start'],
    ['clear-course', 'clear'],
  ])) {
    router.post(`/events/:id/${path}`, onEvent('timing.manage'), (req, res) => {
      parseBody(NoBodySchema, req.body);
      const event = eventById(Number(req.params.id));
      const result = timing.timerEvent(event.id, kind, { source: 'manual', actor: actorOf(req) });
      if (result.ok === false) throw new HttpError(result.code, result.message);
      res.json(result);
    });
  }

  router.post('/events/:id/reset-finish', onEvent('timing.manage'), (req, res) => {
    parseBody(NoBodySchema, req.body);
    res.json(apply(req, Number(req.params.id), 'resetFinish', {}));
  });

  router.post('/events/:id/recalc', onEvent('timing.manage'), (req, res) => {
    parseBody(NoBodySchema, req.body);
    res.json(apply(req, Number(req.params.id), 'recalc', {}));
  });

  router.patch('/runs/:id', onRun('timing.manage'), (req, res) => {
    const body = parseBody(EditRunSchema, req.body);
    const run = runOf(req);
    res.json(apply(req, run.eventId, 'finishRun', { runId: run.id, ...body }));
  });

  // A car on course drove off without finishing: DNF it and take its start off course, so the
  // next finish pairs with the car behind it.
  router.post('/runs/:id/left-course', onRun('timing.manage'), (req, res) => {
    parseBody(NoBodySchema, req.body);
    const run = runOf(req);
    res.json(apply(req, run.eventId, 'leftCourse', { runId: run.id }));
  });

  router.put('/runs/:id/cones', onRun('cones.enter'), (req, res) => {
    const body = parseBody(ConesSchema, req.body);
    const run = runOf(req);
    res.json(apply(req, run.eventId, 'setCones', { runId: run.id, ...body }));
  });

  // --- Fixing mistakes ---------------------------------------------------------------------

  router.post('/runs/:id/swap-driver', onRun('timing.manage'), (req, res) => {
    const { participantId } = parseBody(SwapDriverSchema, req.body);
    const run = runOf(req);
    res.json(apply(req, run.eventId, 'swapDriver', { runId: run.id, participantId }));
  });

  router.post('/runs/:id/change-time-move-up', onRun('timing.manage'), (req, res) => {
    const { rawMs } = parseBody(MoveUpSchema, req.body);
    const run = runOf(req);
    res.json(apply(req, run.eventId, 'changeTimeMoveUp', { runId: run.id, rawMs }));
  });

  router.delete('/runs/:id', onRun('timing.manage'), (req, res) => {
    const { keepTimes } = parseBody(KeepTimesQuerySchema, req.query);
    const run = runOf(req);
    res.json(
      apply(req, run.eventId, keepTimes === '1' ? 'deleteRunKeepTimes' : 'deleteRun', {
        runId: run.id,
      }),
    );
  });

  return router;
}
