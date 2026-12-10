// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, post, put } from './client.js';

/**
 * The USB live backup on the computer running AXti.me (phase 12, P12.3).
 * @typedef {object} UsbBackupStatus
 * @property {boolean} enabled
 * @property {string | null} folder The backup folder on the drive in use.
 * @property {string | null} drive The drive's name.
 * @property {'off' | 'waiting' | 'copying' | 'ok' | 'problem' | 'removed-safely'} state
 * @property {number | null} copiedAt Epoch ms of the last time the drive was up to date.
 * @property {{ code: string, message: string, at: number } | null} problem
 * @property {boolean} warning Show the red bar.
 * @property {string} message
 * @property {number | null} bytes
 */

/**
 * @typedef {object} UsbDrive
 * @property {string} path
 * @property {string} label
 * @property {number | null} freeBytes
 * @property {number | null} totalBytes
 * @property {boolean} hasBackup
 */

/** @returns {Promise<{ status: UsbBackupStatus }>} */
export const getUsbBackup = () => get('/usb-backup');

/** @returns {Promise<{ drives: UsbDrive[] }>} */
export const listUsbDrives = () => get('/usb-backup/drives');

/**
 * @param {string} drive A path from listUsbDrives.
 * @param {boolean} [replace] Overwrite a backup another computer left on it.
 * @returns {Promise<{ status: UsbBackupStatus }>}
 */
export const chooseUsbDrive = (drive, replace = false) => put('/usb-backup', { drive, replace });

/** @returns {Promise<{ status: UsbBackupStatus, safe: boolean }>} */
export const removeUsbSafely = () => post('/usb-backup/remove', {});

/** @returns {Promise<{ status: UsbBackupStatus }>} */
export const turnOffUsbBackup = () => del('/usb-backup');
