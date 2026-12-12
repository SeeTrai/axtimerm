// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { authOf, requirePermission } from '../auth/middleware.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { readRmBackup } from '../domain/importers/rm/read.js';
import {
  previewRmImport,
  REPORT_FILE,
  rmBackupFilesFromZip,
  runRmImport,
  targetProblem,
} from '../services/rmImport.js';
import { HttpError } from './errors.js';
import { ApplyRmImportSchema } from './schemas/rmImport.js';
import { parseBody } from './validate.js';

/** Biggest RM 2 backup zip accepted: the real 2-season backup is under 5 MB zipped. */
export const MAX_RM_BACKUP_BYTES = 256 * 1024 * 1024;

/** An uploaded backup waits here, under a generated name, between preview and import. */
const PENDING = /^pending-([0-9a-f-]{36})\.zip$/;

/**
 * Import from RM 2.x (phase-09 P9.4): upload a backup and see what is in it, then import it,
 * then download the report that compares RM 2's results with RM 3's. It creates clubs and users
 * and reads every member's contact details, so it is the install owner's alone (`clubs.create`).
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/timing.js').createTimingService>} deps.timing
 * @param {string} deps.importsDir Where uploads wait and reports are saved (the data folder's
 *   `imports`).
 * @param {ReturnType<typeof import('../services/backup.js').createBackupService>} [deps.backups]
 *   Makes a backup before each import, and keeps a restore waiting while one runs.
 * @param {() => number} [deps.clock]
 * @returns {import('express').Router}
 */
export function rmImportRouter({ db, timing, importsDir, backups, clock = Date.now }) {
  const router = Router();
  const owner = requirePermission('clubs.create');

  /** @param {string} token */
  const pendingFile = (token) => path.join(importsDir, `pending-${token}.zip`);

  /** Only the latest upload is kept: an older one is never imported by mistake. */
  function clearPending() {
    if (!existsSync(importsDir)) return;
    for (const name of readdirSync(importsDir)) {
      if (PENDING.test(name)) rmSync(path.join(importsDir, name), { force: true });
    }
  }

  // The zip is sent raw with the X-AXTime-Upload header (see requireJsonWrites).
  router.post(
    '/rm-import/preview',
    owner,
    express.raw({ type: () => true, limit: MAX_RM_BACKUP_BYTES }),
    (req, res) => {
      const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const loaded = rmBackupFilesFromZip(bytes);
      if ('problem' in loaded)
        throw new HttpError('validation', loaded.problem, { fields: { file: loaded.problem } });
      const read = readRmBackup(loaded.files);
      if ('problem' in read)
        throw new HttpError('validation', read.problem, { fields: { file: read.problem } });
      clearPending();
      mkdirSync(importsDir, { recursive: true });
      const token = randomUUID();
      writeFileSync(pendingFile(token), bytes);
      res.json({
        token,
        preview: previewRmImport(db, read.model, read.report, { clock }),
        clubs: clubsRepo(db)
          .list()
          .map((c) => ({ id: c.id, name: c.name, shortName: c.shortName })),
      });
    },
  );

  router.post('/rm-import/apply', owner, (req, res) => {
    const body = parseBody(ApplyRmImportSchema, req.body);
    const file = pendingFile(body.token);
    if (!existsSync(file)) {
      throw new HttpError(
        'conflict',
        'That upload is gone (a newer one replaced it). Upload the backup again.',
      );
    }
    const loaded = rmBackupFilesFromZip(readFileSync(file));
    const read = 'problem' in loaded ? loaded : readRmBackup(loaded.files);
    if ('problem' in read) throw new HttpError('validation', read.problem);
    const rmIds = new Set(read.model.clubs.map((c) => c.id));
    /** @type {import('../services/rmImport.js').ClubTargets} */
    const targets = {};
    for (const [i, c] of body.clubs.entries()) {
      if (!rmIds.has(c.rmId)) {
        throw new HttpError('validation', 'Please check the highlighted fields', {
          fields: { [`clubs.${i}.rmId`]: 'Not a club in this backup' },
        });
      }
      if (c.target !== 'new' && !clubsRepo(db).getById(c.target)) {
        throw new HttpError('validation', 'Please check the highlighted fields', {
          fields: { [`clubs.${i}.target`]: 'No such club' },
        });
      }
      targets[c.rmId] = c.target;
    }
    const only = body.clubs.map((c) => c.rmId);
    const problem = targetProblem(db, read.model, targets, only);
    if (problem) {
      throw new HttpError('validation', problem.message, {
        fields: { [`clubs.${only.indexOf(problem.rmId)}.target`]: problem.message },
      });
    }

    const release = backups?.holdRequest();
    try {
      const before = backups?.create('before-import');
      const done = runRmImport({ db, timing, importsDir, clock }, read.model, {
        targets,
        only,
        conePenalty: body.conePenalty,
        readWarnings: read.report.warnings,
        actor: authOf(req)?.user?.username ?? null,
      });
      rmSync(file, { force: true });
      res.json({ ...done, backup: before?.name ?? null });
    } finally {
      release?.();
    }
  });

  router.get('/rm-import/reports/:name', owner, (req, res) => {
    const name = String(req.params.name);
    const file = path.join(importsDir, name);
    if (!REPORT_FILE.test(name) || !existsSync(file))
      throw new HttpError('not_found', 'No such report');
    // Downloaded, not shown here: the page has its own styles, which this app's CSP would block.
    res.download(file, name, { dotfiles: 'deny' });
  });

  return router;
}
