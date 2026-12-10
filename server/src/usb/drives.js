// SPDX-License-Identifier: AGPL-3.0-only

// Finding USB drives for the live backup (phase 12, P12.3). Only mounted drives that the OS
// shows as separate volumes are offered; nothing here mounts, formats or writes.

import { access, readdir, readFile, stat, statfs } from 'node:fs/promises';
import path from 'node:path';

/** The folder made on a drive chosen for the live backup. */
export const BACKUP_FOLDER = 'AXtime Backup';
/** The copy of the database inside it. */
export const COPY_FILE = 'axtime-live.db';
/** Where `axtime install-service` mounts a drive labelled AXTIME on Linux (P12.3). */
export const LINUX_SERVICE_MOUNT = '/media/axtime-backup';
/** The volume label that the Linux service's udev rule mounts at LINUX_SERVICE_MOUNT. */
export const USB_LABEL = 'AXTIME';

/**
 * @typedef {object} Drive
 * @property {string} path Where the drive is mounted.
 * @property {string} label Its name as people see it (the folder name of the mount).
 * @property {number | null} freeBytes
 * @property {number | null} totalBytes
 * @property {boolean} hasBackup Whether it already holds an `AXtime Backup` folder.
 * @property {UsbBackupInfo | null} backup What that backup is, when there is one.
 */

/**
 * A USB live backup on a drive, as its manifest and files tell, without opening the database
 * (restore copies it off the drive first).
 * @typedef {object} UsbBackupInfo
 * @property {string | null} installId The computer that writes it.
 * @property {string | null} computer That computer's name.
 * @property {string[]} clubs
 * @property {number} lastWrittenAt Epoch ms the copy last changed.
 */

// Everything here is asynchronous: a drive that stopped answering must not hold up the server
// (file system calls on a dead mount can hang).

/** @param {string} dir @returns {Promise<string[]>} */
async function subfolders(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

/** @param {string} dir */
async function isDir(dir) {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether a folder is where a drive is mounted, not just an empty folder on this computer's own
 * disk (an unmounted `/mnt/usb`, or the folder a pulled stick left behind): a mount point sits
 * on another device than its parent.
 * @param {string} dir
 */
async function isMountPoint(dir) {
  try {
    const [own, parent] = await Promise.all([stat(dir), stat(path.dirname(dir))]);
    return own.isDirectory() && own.dev !== parent.dev;
  } catch {
    return false;
  }
}

/**
 * @param {string[]} dirs
 * @param {(dir: string) => Promise<boolean>} keep
 */
async function filterAsync(dirs, keep) {
  const kept = await Promise.all(dirs.map(keep));
  return dirs.filter((_, i) => kept[i]);
}

/**
 * Folders where a removable drive is mounted now, per OS.
 * @param {NodeJS.Platform} platform
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<string[]>}
 */
export async function candidateMounts(platform, env) {
  if (platform === 'win32') {
    const system = (env.SystemDrive ?? 'C:').toUpperCase();
    /** @type {string[]} */
    const letters = [];
    for (let code = 'D'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code++) {
      const drive = `${String.fromCharCode(code)}:`;
      if (drive !== system) letters.push(`${drive}\\`);
    }
    // A drive letter is a volume of its own.
    return filterAsync(letters, isDir);
  }
  // macOS: /Volumes also lists the startup disk, as a link to /; the mount check drops it.
  const dirs =
    platform === 'darwin'
      ? await subfolders('/Volumes')
      : [
          LINUX_SERVICE_MOUNT,
          // Desktop Linux mounts drives at /media/<user>/<label> or /run/media/<user>/<label>.
          ...(
            await Promise.all(
              (
                await subfolders('/media')
              )
                .filter((dir) => dir !== LINUX_SERVICE_MOUNT)
                .map(subfolders),
            )
          ).flat(),
          ...(await Promise.all((await subfolders('/run/media')).map(subfolders))).flat(),
          ...(await subfolders('/mnt')),
        ];
  return filterAsync(dirs, isMountPoint);
}

/**
 * A drive's name as people see it: the folder it is mounted at, or a Windows drive root itself.
 * @param {string} mount
 */
export function driveLabel(mount) {
  return path.basename(mount.replace(/[\\/]+$/, '')) || mount;
}

/**
 * The drives a live backup can go on.
 *
 * @param {object} [options]
 * @param {NodeJS.Platform} [options.platform]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {string[]} [options.extraRoots] Folders whose subfolders count as drives too, without
 *   the mount check (`AXTIME_USB_ROOTS`, for tests, the e2e suite and the executable smoke test).
 * @param {boolean} [options.systemMounts] Also look where the OS mounts drives (off in tests).
 * @returns {Promise<Drive[]>}
 */
export async function listDrives({
  platform = process.platform,
  env = process.env,
  extraRoots = (env.AXTIME_USB_ROOTS ?? '').split(path.delimiter).filter(Boolean),
  systemMounts = true,
} = {}) {
  const mounts = [
    ...(await Promise.all(extraRoots.map(subfolders))).flat(),
    ...(systemMounts ? await candidateMounts(platform, env) : []),
  ];
  const unique = [...new Set(mounts)];
  return Promise.all(
    unique.map(async (mount) => {
      let freeBytes = null;
      let totalBytes = null;
      try {
        const fs = await statfs(mount);
        freeBytes = fs.bavail * fs.bsize;
        totalBytes = fs.blocks * fs.bsize;
      } catch {
        // Some mounts (network shares, odd file systems) don't say; still offered.
      }
      const backup = await describeUsbBackup(path.join(mount, BACKUP_FOLDER));
      const hasBackup = backup !== null;
      return {
        path: mount,
        label: driveLabel(mount),
        freeBytes,
        totalBytes,
        hasBackup,
        backup,
      };
    }),
  );
}

/**
 * The manifest the USB writer keeps beside the copy, or null.
 * @param {string} folder The `AXtime Backup` folder.
 * @returns {Promise<{ installId?: string, computer?: string, clubs?: string[] } | null>}
 */
export async function readUsbManifest(folder) {
  try {
    const parsed = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * What the USB backup in `folder` is, or null when there is none.
 * @param {string} folder
 * @returns {Promise<UsbBackupInfo | null>}
 */
export async function describeUsbBackup(folder) {
  let copied;
  try {
    copied = await stat(path.join(folder, COPY_FILE));
  } catch {
    return null;
  }
  const manifest = await readUsbManifest(folder);
  // A journal left by a pulled stick is part of the copy too.
  const journal = await stat(path.join(folder, `${COPY_FILE}-journal`)).catch(() => null);
  return {
    installId: typeof manifest?.installId === 'string' ? manifest.installId : null,
    computer: typeof manifest?.computer === 'string' ? manifest.computer : null,
    clubs: Array.isArray(manifest?.clubs)
      ? manifest.clubs.filter((c) => typeof c === 'string')
      : [],
    lastWrittenAt: Math.floor(Math.max(copied.mtimeMs, journal?.mtimeMs ?? 0)),
  };
}

/**
 * Where the database of a USB backup is: given the `AXtime Backup` folder, the drive holding
 * it, or the `axtime-live.db` file itself.
 * @param {string} location
 * @returns {Promise<{ folder: string, dbFile: string } | { problem: string }>}
 */
export async function findUsbBackup(location) {
  const info = await stat(location).catch(() => null);
  if (!info) return { problem: `Nothing at ${location}.` };
  const candidates = info.isDirectory()
    ? [path.join(location, COPY_FILE), path.join(location, BACKUP_FOLDER, COPY_FILE)]
    : [location];
  for (const dbFile of candidates) {
    if (
      await access(dbFile).then(
        () => true,
        () => false,
      )
    ) {
      if (path.basename(dbFile) !== COPY_FILE && !dbFile.endsWith('.db')) break;
      return { folder: path.dirname(dbFile), dbFile };
    }
  }
  return { problem: `There is no AXti.me USB backup (${COPY_FILE}) at ${location}.` };
}

/**
 * Whether `folder` is the backup folder on one of the drives listed now.
 * @param {string} folder
 * @param {Drive[]} drives
 */
export function isOnListedDrive(folder, drives) {
  return drives.some((drive) => path.join(drive.path, BACKUP_FOLDER) === folder);
}
