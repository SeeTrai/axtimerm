// SPDX-License-Identifier: AGPL-3.0-only
import { sizeText } from './backups.js';

/** The folder the server makes on a chosen drive (server/src/usb/drives.js). */
export const BACKUP_FOLDER = 'AXtime Backup';

/**
 * One line about the USB live backup, for the event home and the Backups page.
 * @param {import('./api/usbBackup.js').UsbBackupStatus} status
 * @returns {string}
 */
export function usbStatusText(status) {
  if (!status.enabled) return 'Off. Choose a USB drive to keep a live copy on it.';
  const drive = status.drive ?? 'the USB drive';
  if (status.state === 'ok') {
    return `Up to date (${drive}${status.bytes ? `, ${sizeText(status.bytes)}` : ''})`;
  }
  return status.message;
}

/**
 * The red bar's words: when it stopped and what to do.
 * @param {import('./api/usbBackup.js').UsbBackupStatus} status
 * @returns {string}
 */
export function usbWarningText(status) {
  const at = status.problem?.at ?? status.copiedAt;
  const time = at ? new Date(at).toLocaleTimeString(undefined, { timeStyle: 'short' }) : null;
  const since = time ? ` since ${time}` : '';
  if (status.problem?.code === 'removed') {
    return `USB backup stopped${since}: the drive was removed. Plug it back in, or choose another drive.`;
  }
  if (status.problem?.code === 'full') {
    return `USB backup stopped${since}: the drive is full. Choose another drive.`;
  }
  if (status.problem?.code === 'foreign') {
    return 'USB backup is waiting: the drive holds another computer’s backup. Choose what to do on the Backups page.';
  }
  if (status.problem) return `USB backup stopped${since}: ${status.problem.message}`;
  return `USB backup is behind${since}. ${status.message}`;
}

/**
 * One line about a USB backup found on a drive (P12.5): whose, which clubs, how fresh.
 * @param {import('./api/usbBackup.js').UsbBackupInfo} backup
 */
export function usbBackupText(backup) {
  const from = backup.computer ? `from ${backup.computer}` : 'from another computer';
  const clubs = backup.clubs.length ? ` (${backup.clubs.join(', ')})` : '';
  const when = new Date(backup.lastWrittenAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return `AXti.me backup ${from}${clubs}, last written ${when}`;
}

/**
 * How a stick's backup compares with the data here (P12.5): a newer one is worth a look (a
 * computer carried on without this one); restoring an older one goes back in time.
 * @param {import('./api/usbBackup.js').UsbBackupInfo} backup
 * @param {number | null} lastChangeAt When the data here last changed.
 * @returns {'newer' | 'older' | null}
 */
export function compareUsbBackup(backup, lastChangeAt) {
  if (lastChangeAt === null) return null;
  return backup.lastWrittenAt > lastChangeAt ? 'newer' : 'older';
}
