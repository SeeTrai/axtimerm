// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { eventsRepo } from '../db/repos/events.js';
import { RELEASES_URL } from '../project.js';
import { HttpError } from './errors.js';
import { UpdateCheckSchema, UpdateDownloadSchema } from './schemas/server.js';
import { NoBodySchema } from './schemas/timing.js';
import { parseBody } from './validate.js';

/**
 * The local date (YYYY-MM-DD) of an epoch ms, as event dates are stored.
 * @param {number} ms
 */
export function localDate(ms) {
  const d = new Date(ms);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Server settings: this computer's data folder, version and how it runs, and "Check for
 * updates" (services/updates.js). For the owner and club admins (`server.manage`).
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {string} deps.version
 * @param {{ commit: string, target: string } | null} deps.build
 * @param {string} deps.dataDir
 * @param {ReturnType<typeof import('../services/updates.js').createUpdates>} deps.updates
 * @param {import('../services/updates.js').InstallInfo} deps.install
 * @param {boolean} deps.updatesEnabled
 * @param {() => number} deps.clock
 * @returns {import('express').Router}
 */
export function serverRouter({
  db,
  version,
  build,
  dataDir,
  updates,
  install,
  updatesEnabled,
  clock,
}) {
  const router = Router();
  const audit = auditRepo(db);
  const events = eventsRepo(db);
  const manage = requirePermission('server.manage');

  /** @param {import('express').Request} req */
  const actorOf = (req) => authOf(req)?.user?.username ?? null;

  const enabled = () => {
    if (!updatesEnabled) {
      throw new HttpError('conflict', 'Checking for updates is turned off on this computer.');
    }
  };

  /** Events today, and the live one, for the race-day warning. */
  function eventsNow() {
    const today = events.listOnDate(localDate(clock()));
    const live = events.getLive();
    const list = live && !today.some((e) => e.id === live.id) ? [...today, live] : today;
    return list.map((e) => ({ id: e.id, name: e.name, date: e.date, isLive: e.isLive }));
  }

  router.get('/server', manage, (_req, res) => {
    res.json({
      version,
      build,
      dataDir,
      node: process.version,
      install,
      updates: { enabled: updatesEnabled, releasesUrl: RELEASES_URL },
      eventsNow: eventsNow(),
    });
  });

  router.post('/server/updates/check', manage, async (req, res) => {
    enabled();
    const { includePrereleases } = parseBody(UpdateCheckSchema, req.body);
    const result = await updates.check({ includePrereleases });
    // A failed check is an answer, not an error: offline is normal at an event.
    if (!result.ok) return res.json(result);
    res.json({
      ...result,
      sourceSteps:
        !install.packaged && result.latest && result.updateAvailable
          ? updates.sourceSteps(result.latest.version)
          : [],
    });
  });

  router.get('/server/updates/download', manage, (_req, res) => {
    res.json(updates.status());
  });

  router.post('/server/updates/download', manage, (req, res) => {
    enabled();
    const { version: wanted } = parseBody(UpdateDownloadSchema, req.body);
    const started = updates.start(wanted);
    if ('problem' in started) throw new HttpError(started.code, started.problem);
    audit.record({ actor: actorOf(req), action: 'update.download', detail: { version: wanted } });
    res.status(202).json({ download: started.download });
  });

  router.delete('/server/updates/download', manage, (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    res.json(updates.remove());
  });

  return router;
}
