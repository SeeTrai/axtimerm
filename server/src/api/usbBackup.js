// SPDX-License-Identifier: AGPL-3.0-only
import { Router } from 'express';
import { authOf, requireAuth, requirePermission } from '../auth/middleware.js';
import { auditRepo } from '../db/repos/audit.js';
import { HttpError } from './errors.js';
import { NoBodySchema } from './schemas/timing.js';
import { ChooseDriveSchema } from './schemas/usbBackup.js';
import { parseBody } from './validate.js';

/**
 * The USB live backup (phase 12, P12.3). Anyone signed in may see its status, because the red
 * "USB backup stopped" bar is for every operator. Choosing, removing or turning off a drive is
 * the install owner's (`backups.manage`, like backups): the drive holds every club's data.
 *
 * @param {object} deps
 * @param {import('../db/sqlite.js').Db} deps.db
 * @param {ReturnType<typeof import('../services/usbBackup.js').createUsbBackupService>} deps.usb
 * @returns {import('express').Router}
 */
export function usbBackupRouter({ db, usb }) {
  const router = Router();
  const audit = auditRepo(db);
  const manage = requirePermission('backups.manage');

  /** @param {import('express').Request} req */
  const actorOf = (req) => authOf(req)?.user?.username ?? null;

  router.get('/usb-backup', requireAuth, (_req, res) => {
    res.json({ status: usb.status() });
  });

  router.get('/usb-backup/drives', manage, async (_req, res) => {
    res.json({ drives: await usb.drives() });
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

  router.delete('/usb-backup', manage, async (req, res) => {
    await usb.turnOff();
    audit.record({ actor: actorOf(req), action: 'usb_backup.off' });
    res.json({ status: usb.status() });
  });

  return router;
}
