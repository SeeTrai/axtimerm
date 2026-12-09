// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, post } from './client.js';

/**
 * A backup kept on live.axti.me (phase-10 P10.6). `rm2` ones came from RM 2.3's cloud.
 * @typedef {{ id: string, label: string, format: 'axtbak' | 'rm2', createdAt: string, size: number, sha256: string }} CloudBackup
 */

/**
 * @param {number} clubId
 * @returns {Promise<{ items: CloudBackup[], uploadProblem: string | null }>}
 */
export const listCloudBackups = (clubId) => get(`/clubs/${clubId}/cloud-backups`);

/**
 * @param {number} clubId
 * @param {string} label
 * @returns {Promise<{ item: CloudBackup, local: string }>}
 */
export const sendCloudBackup = (clubId, label) => post(`/clubs/${clubId}/cloud-backups`, { label });

/**
 * @param {number} clubId
 * @param {string} id
 * @returns {Promise<import('./backups.js').Restored>}
 */
export const restoreCloudBackup = (clubId, id) =>
  post(`/clubs/${clubId}/cloud-backups/${encodeURIComponent(id)}/restore`, {});

/** @param {number} clubId @param {string} id */
export const deleteCloudBackup = (clubId, id) =>
  del(`/clubs/${clubId}/cloud-backups/${encodeURIComponent(id)}`);

/** @param {number} clubId @param {string} id */
export const cloudBackupUrl = (clubId, id) =>
  `/api/v1/clubs/${clubId}/cloud-backups/${encodeURIComponent(id)}/file`;
