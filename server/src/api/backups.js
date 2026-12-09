// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import express, { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { HttpError } from './errors.js';
import { NoBodySchema } from './schemas/timing.js';
import { parseBody } from './validate.js';

/** Biggest backup accepted for a restore: far above a busy club's decade of data. */
export const MAX_BACKUP_BYTES = 1024 * 1024 * 1024;

/**
 * Backups (phase-08 P8.5): list, make, download and restore. A backup holds every club's data,
 * members' contact details included, so it is the install owner's alone (`backups.manage`).
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/backup.js').createBackupService>} deps.backups
 * @returns {import('express').Router}
 */
export function backupsRouter({ db, backups }) {
  const router = Router();
  const audit = auditRepo(db);
  const manage = requirePermission('backups.manage');

  /** @param {import('express').Request} req */
  const actorOf = (req) => authOf(req)?.user?.username ?? null;

  router.get('/backups', manage, (_req, res) => {
    res.json({ items: backups.list(), dir: backups.dir });
  });

  router.post('/backups', manage, (req, res) => {
    parseBody(NoBodySchema, req.body);
    const item = backups.create('manual');
    audit.record({ actor: actorOf(req), action: 'backup.create', detail: { name: item.name } });
    res.status(201).json({ item });
  });

  router.get('/backups/:name', manage, (req, res) => {
    const file = backups.fileOf(String(req.params.name));
    if (!file) throw new HttpError('not_found', 'No such backup');
    res.download(file, String(req.params.name), { dotfiles: 'deny' });
  });

  /**
   * @param {import('express').Request} req
   * @param {import('express').Response} res
   * @param {Uint8Array} bytes
   * @param {string} source
   */
  async function restore(req, res, bytes, source) {
    const done = await backups.restore(bytes, { actor: actorOf(req), source });
    if ('problem' in done) {
      const fields = done.code === 'validation' ? { file: done.problem } : undefined;
      throw new HttpError(done.code, done.problem, { fields });
    }
    // The restored database has its own users and sessions: whoever restored it may need to
    // sign in again, as an account from the backup.
    res.json({
      restored: {
        app: done.manifest.app,
        createdAt: done.manifest.createdAt,
        clubs: done.manifest.clubs,
      },
      before: done.before,
    });
  }

  router.post('/backups/:name/restore', manage, async (req, res) => {
    parseBody(NoBodySchema, req.body);
    const name = String(req.params.name);
    const file = backups.fileOf(name);
    if (!file) throw new HttpError('not_found', 'No such backup');
    await restore(req, res, readFileSync(file), name);
  });

  // The file is sent raw with the X-AXTime-Upload header (see requireJsonWrites).
  router.post(
    '/backups/restore',
    manage,
    express.raw({ type: () => true, limit: MAX_BACKUP_BYTES }),
    async (req, res) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      await restore(req, res, body, 'uploaded file');
    },
  );

  return router;
}
