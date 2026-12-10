// SPDX-License-Identifier: AGPL-3.0-only

// Finding USB drives for the live backup (phase 12, P12.3). Only mounted drives that the OS
// shows as separate volumes are offered; nothing here mounts, formats or writes.

import { existsSync, readdirSync, statfsSync, statSync } from 'node:fs';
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
 */

/** @param {string} dir @returns {string[]} */
function subfolders(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

/** @param {string} dir */
function isDir(dir) {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Folders where a removable drive may be mounted, per OS.
 * @param {NodeJS.Platform} platform
 * @param {NodeJS.ProcessEnv} env
 * @returns {string[]}
 */
export function candidateMounts(platform, env) {
  if (platform === 'win32') {
    const system = (env.SystemDrive ?? 'C:').toUpperCase();
    /** @type {string[]} */
    const letters = [];
    for (let code = 'D'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code++) {
      const drive = `${String.fromCharCode(code)}:`;
      if (drive !== system) letters.push(`${drive}\\`);
    }
    return letters.filter(isDir);
  }
  if (platform === 'darwin') {
    // /Volumes also lists the startup disk, as a link to /.
    return subfolders('/Volumes').filter((dir) => {
      try {
        return statSync(dir).dev !== statSync('/').dev;
      } catch {
        return false;
      }
    });
  }
  return [
    ...(isDir(LINUX_SERVICE_MOUNT) ? [LINUX_SERVICE_MOUNT] : []),
    // Desktop Linux mounts drives at /media/<user>/<label> or /run/media/<user>/<label>.
    ...subfolders('/media')
      .filter((dir) => dir !== LINUX_SERVICE_MOUNT)
      .flatMap(subfolders),
    ...subfolders('/run/media').flatMap(subfolders),
    ...subfolders('/mnt'),
  ];
}

/**
 * The drives a live backup can go on.
 *
 * @param {object} [options]
 * @param {NodeJS.Platform} [options.platform]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {string[]} [options.extraRoots] Folders whose subfolders count as drives too
 *   (`AXTIME_USB_ROOTS`, for tests, the e2e suite and the executable smoke test).
 * @param {boolean} [options.systemMounts] Also look where the OS mounts drives (off in tests).
 * @returns {Drive[]}
 */
export function listDrives({
  platform = process.platform,
  env = process.env,
  extraRoots = (env.AXTIME_USB_ROOTS ?? '').split(path.delimiter).filter(Boolean),
  systemMounts = true,
} = {}) {
  const mounts = [
    ...extraRoots.flatMap(subfolders),
    ...(systemMounts ? candidateMounts(platform, env) : []),
  ];
  const seen = new Set();
  /** @type {Drive[]} */
  const drives = [];
  for (const mount of mounts) {
    if (seen.has(mount)) continue;
    seen.add(mount);
    let freeBytes = null;
    let totalBytes = null;
    try {
      const fs = statfsSync(mount);
      freeBytes = fs.bavail * fs.bsize;
      totalBytes = fs.blocks * fs.bsize;
    } catch {
      // Some mounts (network shares, odd file systems) don't say; still offered.
    }
    drives.push({
      path: mount,
      label: path.basename(mount.replace(/[\\/]+$/, '')) || mount,
      freeBytes,
      totalBytes,
      hasBackup: existsSync(path.join(mount, BACKUP_FOLDER, COPY_FILE)),
    });
  }
  return drives;
}

/**
 * Whether `folder` is the backup folder on one of the drives listed now.
 * @param {string} folder
 * @param {Drive[]} drives
 */
export function isOnListedDrive(folder, drives) {
  return drives.some((drive) => path.join(drive.path, BACKUP_FOLDER) === folder);
}
