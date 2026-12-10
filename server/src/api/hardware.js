// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { eventsRepo } from '../db/repos/events.js';
import { machineSettingsRepo, settingsRepo } from '../db/repos/settings.js';
import { parseCapture } from '../hardware/capture.js';
import { SETTINGS_KEY } from '../hardware/manager.js';
import { DEMO_SETTINGS_KEY } from '../services/demo.js';
import { HttpError } from './errors.js';
import { CAPTURE_NAME, HardwareSettingsSchema, ReplaySchema } from './schemas/hardware.js';
import { NoBodySchema } from './schemas/timing.js';
import { parseBody } from './validate.js';

/**
 * The hardware API (phase 5, P5.5). The timer is one per install and feeds the live event, so
 * permission is checked against the live event's club; with no live event only the owner may
 * change it.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../hardware/manager.js').createHardwareManager>} deps.hardware
 * @param {string} deps.capturesDir recordings and files to replay
 * @param {string} deps.installId This computer: the timer settings are its own (phase 12).
 * @returns {import('express').Router}
 */
export function hardwareRouter({ db, hardware, capturesDir, installId }) {
  const router = Router();
  const events = eventsRepo(db);
  const settings = settingsRepo(db);
  const machineSettings = machineSettingsRepo(db, installId);
  const audit = auditRepo(db);

  const manage = requirePermission('timing.manage', {
    resolve: () => {
      const live = events.getLive();
      // The demo club's logins are public (docs/demo.md), so while its event is live the
      // install's real timer stays with the owner.
      const demo = /** @type {{ clubId?: number } | undefined} */ (settings.get(DEMO_SETTINGS_KEY));
      if (!live || live.clubId === demo?.clubId) return { clubId: null };
      return { clubId: live.clubId, eventId: live.id };
    },
  });

  /** @param {import('express').Request} req @param {string} action @param {unknown} [detail] */
  function record(req, action, detail) {
    const auth = authOf(req);
    const live = events.getLive();
    audit.record({
      actor: auth?.user?.username ?? `worker:${auth?.role}`,
      clubId: live?.clubId ?? null,
      eventId: live?.id ?? null,
      action: `hardware.${action}`,
      detail,
    });
  }

  /** @param {import('express').Response} res */
  const sendStatus = (res) => res.json({ status: hardware.status(), live: liveOf() });
  const liveOf = () => {
    const live = events.getLive();
    return live ? { id: live.id, name: live.name, numberOfSplits: live.numberOfSplits } : null;
  };

  function captures() {
    try {
      return readdirSync(capturesDir)
        .filter((name) => CAPTURE_NAME.test(name))
        .map((name) => {
          const stat = statSync(path.join(capturesDir, name));
          return { name, size: stat.size, modifiedAt: stat.mtimeMs };
        })
        .sort((a, b) => b.modifiedAt - a.modifiedAt);
    } catch {
      return [];
    }
  }

  /** @param {string} name */
  function captureFile(name) {
    if (!CAPTURE_NAME.test(name) || !captures().some((c) => c.name === name)) {
      throw new HttpError('not_found', 'No such capture');
    }
    return path.join(capturesDir, name);
  }

  router.get('/hardware', manage, (_req, res) => sendStatus(res));

  router.get('/hardware/battery', manage, (_req, res) => {
    res.json({ battery: hardware.status().battery });
  });

  router.get('/hardware/ports', manage, async (_req, res) => {
    const result = await hardware.listPorts();
    res.json('error' in result ? { ports: [], error: result.error } : { ports: result.ports });
  });

  router.put('/hardware', manage, async (req, res) => {
    const body = parseBody(HardwareSettingsSchema, req.body);
    machineSettings.set(SETTINGS_KEY, body);
    record(req, 'settings', body);
    // Apply right away: a new port or interface means a new connection.
    await hardware.restart();
    sendStatus(res);
  });

  /** Simple actions with no body. */
  for (const [route, action] of /** @type {const} */ ([
    ['start', () => hardware.start()],
    ['stop', () => hardware.stop()],
    ['restart', () => hardware.restart()],
    ['reset-start', () => hardware.resetStart()],
    ['reset-finish', () => hardware.resetFinish()],
    ['reset-all', () => hardware.resetAll()],
  ])) {
    router.post(`/hardware/${route}`, manage, async (req, res) => {
      parseBody(NoBodySchema, req.body ?? {});
      record(req, route);
      await action();
      sendStatus(res);
    });
  }

  router.get('/hardware/captures', manage, (_req, res) => {
    res.json({ items: captures() });
  });

  router.get('/hardware/captures/:name', manage, (req, res) => {
    const file = captureFile(String(req.params.name));
    res.download(file, path.basename(file));
  });

  router.post('/hardware/replay', manage, (req, res) => {
    const body = parseBody(ReplaySchema, req.body);
    const file = captureFile(body.file);
    let capture;
    try {
      capture = parseCapture(readFileSync(file, 'utf8'));
    } catch (err) {
      throw new HttpError(
        'validation',
        `That file can’t be replayed: ${/** @type {Error} */ (err).message}`,
      );
    }
    if (!events.getLive())
      throw new HttpError('conflict', 'Make an event live before replaying into it.');
    record(req, 'replay', body);
    // Plays in the background; the status says when it ends.
    hardware.replay(capture, { name: body.file, speed: body.speed });
    sendStatus(res);
  });

  return router;
}
