// SPDX-License-Identifier: AGPL-3.0-only
import path from 'node:path';
import { Router } from 'express';
import { authOf, requireAuth, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { replicaLogRepo } from '../db/repos/replicaLog.js';
import { BACKUP_FOLDER } from '../usb/drives.js';
import { HttpError } from './errors.js';
import { NoBodySchema } from './schemas/timing.js';
import { ChooseDriveSchema, RestoreDriveSchema } from './schemas/usbBackup.js';
import { parseBody } from './validate.js';

/**
 * The USB live backup (phase 12, P12.3). Anyone signed in may see its status, because the red
 * "USB backup stopped" bar is for every operator. Choosing, removing or turning off a drive is
 * the install owner's (`backups.manage`, like backups): the drive holds every club's data.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/usbBackup.js').createUsbBackupService>} deps.usb
 * @param {ReturnType<typeof import('../services/backup.js').createBackupService>} [deps.backups]
 * @returns {import('express').Router}
 */
export function usbBackupRouter({ db, usb, backups }) {
  const router = Router();
  const audit = auditRepo(db);
  const manage = requirePermission('backups.manage');

  /** @param {import('express').Request} req */
  const actorOf = (req) => authOf(req)?.user?.username ?? null;

  router.get('/usb-backup', requireAuth, (_req, res) => {
    res.json({ status: usb.status() });
  });

  router.get('/usb-backup/drives', manage, async (_req, res) => {
    // When this computer's data last changed, so the page can tell a stick's backup that is
    // newer than what is here (a computer that carried on without this one) from an older one.
    const lastChangeAt = replicaLogRepo(db).exists() ? replicaLogRepo(db).lastAt() : null;
    res.json({ drives: await usb.drives(), lastChangeAt });
  });

  router.put('/usb-backup', manage, async (req, res) => {
    const body = parseBody(ChooseDriveSchema, req.body);
    // Only a drive the server lists itself: a path from the browser is never trusted.
    if (!(await usb.choose(body.drive, { replace: body.replace }))) {
      throw new HttpError('validation', 'That drive is not plugged in any more', {
        fields: { drive: 'Choose one of the drives listed' },
      });
    }
    audit.record({
      actor: actorOf(req),
      action: 'usb_backup.choose',
      detail: { drive: body.drive, replace: body.replace },
    });
    res.json({ status: usb.status() });
  });

  router.post('/usb-backup/remove', manage, async (req, res) => {
    parseBody(NoBodySchema, req.body);
    const safe = await usb.removeSafely();
    audit.record({ actor: actorOf(req), action: 'usb_backup.remove', detail: { safe } });
    // Not safe: the status says why (and keeps the warning), so the screen can say so.
    res.json({ status: usb.status(), safe });
  });

  // Restore from a stick (P12.5), with the same typed RESTORE on the page as a backup file.
  if (backups) {
    router.post('/usb-backup/restore', manage, async (req, res) => {
      const { drive } = parseBody(RestoreDriveSchema, req.body);
      res.json(await restoreFromDrive({ usb, backups, drive, actor: actorOf(req) }));
    });
  }

  router.delete('/usb-backup', manage, async (req, res) => {
    await usb.turnOff();
    audit.record({ actor: actorOf(req), action: 'usb_backup.off' });
    res.json({ status: usb.status() });
  });

  return router;
}

/**
 * Restores the USB backup on a listed drive, then keeps that drive as this computer's live
 * backup (its copy is made again from the restored data), so the event carries on protected.
 * Shared by the Backups page and the setup wizard.
 * @param {object} input
 * @param {ReturnType<typeof import('../services/usbBackup.js').createUsbBackupService>} input.usb
 * @param {ReturnType<typeof import('../services/backup.js').createBackupService>} input.backups
 * @param {string} input.drive
 * @param {string | null} input.actor
 */
export async function restoreFromDrive({ usb, backups, drive, actor }) {
  // Only a drive the server lists itself: a path from the browser is never trusted.
  const listed = (await usb.drives()).find((d) => d.path === drive);
  if (!listed) {
    throw new HttpError('validation', 'That drive is not plugged in any more', {
      fields: { drive: 'Choose one of the drives listed' },
    });
  }
  if (!listed.backup) {
    throw new HttpError('validation', 'There is no AXti.me USB backup on that drive', {
      fields: { drive: 'Choose a drive with a USB backup' },
    });
  }
  // The stick in use holds what is here already; restoring it would only go back a moment.
  if (usb.status().folder === path.join(listed.path, BACKUP_FOLDER)) {
    throw new HttpError(
      'conflict',
      'That is the USB backup this computer is writing to now: it already holds this data',
    );
  }
  const done = await backups.restoreUsb(listed.path, { actor, source: `USB ${listed.label}` });
  if ('problem' in done) {
    const fields = done.code === 'validation' ? { drive: done.problem } : undefined;
    throw new HttpError(done.code, done.problem, { fields });
  }
  // The copy on the stick is the restored data's older self: replaced by a fresh one.
  await usb.choose(listed.path, { replace: true });
  return {
    restored: {
      app: done.manifest.app,
      createdAt: done.manifest.createdAt,
      clubs: done.manifest.clubs,
    },
    before: done.before,
    status: usb.status(),
  };
}
