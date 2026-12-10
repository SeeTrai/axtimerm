// SPDX-License-Identifier: AGPL-3.0-only

// Cloud backups (phase-10 P10.6): list, send, download, restore and delete a club's backups on
// the live server. Like local backups, only the install owner (`backups.manage`): a backup holds
// members' contact details, and a restore replaces everything.

import { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { HttpError } from './errors.js';
import { CloudBackupSchema } from './schemas/cloudBackups.js';
import { NoBodySchema } from './schemas/timing.js';
import { parseBody } from './validate.js';

/**
 * Turns a cloud problem into the API error: the live server's trouble is a 502.
 * @param {import('../services/cloudBackup.js').CloudProblem | { ok: false, code: 'validation' | 'conflict', problem: string }} p
 * @returns {never}
 */
function fail(p) {
  if (p.code === 'unavailable') throw new HttpError('conflict', p.problem, { status: 502 });
  const fields = p.code === 'validation' ? { file: p.problem } : undefined;
  throw new HttpError(p.code, p.problem, { fields });
}

/**
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/cloudBackup.js').createCloudBackups>} deps.cloud
 * @param {boolean} [deps.enabled] False when the config turns live.axti.me off on this computer
 *   (P10.7): every cloud backup route talks to live, so all of them answer 503.
 */
export function cloudBackupsRouter({ db, cloud, enabled = true }) {
  const router = Router();
  const audit = auditRepo(db);
  const permitted = requirePermission('backups.manage');
  /** @type {import('express').RequestHandler[]} */
  const manage = [
    permitted,
    (_req, _res, next) => {
      if (enabled) return next();
      next(
        new HttpError('conflict', 'Live results are turned off on this computer.', {
          status: 503,
        }),
      );
    },
  ];

  /** @param {import('express').Request} req */
  const actorOf = (req) => authOf(req)?.user?.username ?? null;
  /** @param {import('express').Request} req */
  const clubIdOf = (req) => Number(req.params.clubId);

  router.get('/clubs/:clubId/cloud-backups', manage, async (req, res) => {
    const clubId = clubIdOf(req);
    const listed = await cloud.list(clubId);
    if ('problem' in listed) fail(listed);
    res.json({ items: listed.items, uploadProblem: cloud.uploadProblem(clubId) });
  });

  router.post('/clubs/:clubId/cloud-backups', manage, async (req, res) => {
    const { label } = parseBody(CloudBackupSchema, req.body ?? {});
    const clubId = clubIdOf(req);
    const sent = await cloud.upload(clubId, { label });
    if ('problem' in sent) fail(sent);
    audit.record({
      actor: actorOf(req),
      clubId,
      action: 'backup.cloud.upload',
      detail: { id: sent.item.id, local: sent.local },
    });
    res.status(201).json({ item: sent.item, local: sent.local });
  });

  router.get('/clubs/:clubId/cloud-backups/:id/file', manage, async (req, res) => {
    const got = await cloud.download(clubIdOf(req), String(req.params.id));
    if ('problem' in got) fail(got);
    // Named here, never from the label: a name from outside never reaches a header unchecked.
    const day = got.item.createdAt.slice(0, 10).replace(/[^0-9-]/g, '');
    const name =
      got.item.format === 'axtbak' ? `axtime-cloud-${day}.axtbak` : `rm2-cloud-backup-${day}.zip`;
    res.attachment(name);
    res.type('application/octet-stream');
    res.send(Buffer.from(got.bytes));
  });

  router.post('/clubs/:clubId/cloud-backups/:id/restore', manage, async (req, res) => {
    parseBody(NoBodySchema, req.body ?? {});
    const done = await cloud.restore(clubIdOf(req), String(req.params.id), {
      actor: actorOf(req),
    });
    if ('problem' in done) fail(done);
    res.json({
      restored: {
        app: done.manifest.app,
        createdAt: done.manifest.createdAt,
        clubs: done.manifest.clubs,
      },
      before: done.before,
    });
  });

  router.delete('/clubs/:clubId/cloud-backups/:id', manage, async (req, res) => {
    const clubId = clubIdOf(req);
    const done = await cloud.remove(clubId, String(req.params.id));
    if ('problem' in done) fail(done);
    audit.record({
      actor: actorOf(req),
      clubId,
      action: 'backup.cloud.delete',
      detail: { id: String(req.params.id) },
    });
    res.json({ ok: true });
  });

  return router;
}
