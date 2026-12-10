// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, post } from './client.js';

/**
 * @typedef {import('../../../server/src/domain/updates/steps.js').InstallInfo} InstallInfo
 * @typedef {import('../../../server/src/domain/updates/steps.js').UpgradeStep} UpgradeStep
 * @typedef {import('../../../server/src/services/updates.js').DownloadState} DownloadState
 */

/**
 * @typedef {object} ServerInfo
 * @property {string} version
 * @property {{ commit: string, target: string } | null} build
 * @property {string} dataDir Where this computer keeps AXti.me's data.
 * @property {string} node
 * @property {InstallInfo} install
 * @property {{ enabled: boolean, releasesUrl: string }} updates
 * @property {{ id: number, name: string, date: string, isLive: boolean }[]} eventsNow Events
 *   today, and the live one.
 */

/**
 * @typedef {object} ReleaseInfo
 * @property {string} version
 * @property {string} name
 * @property {string} notes
 * @property {boolean} prerelease
 * @property {string | null} publishedAt
 * @property {string} url
 */

/**
 * @typedef {{ ok: false, problem: string } | {
 *   ok: true,
 *   checkedAt: number,
 *   current: string,
 *   includePrereleases: boolean,
 *   latest: ReleaseInfo | null,
 *   updateAvailable: boolean,
 *   newer: ReleaseInfo[],
 *   asset: { name: string, size: number } | null,
 *   sourceSteps: UpgradeStep[],
 * }} UpdateCheck
 */

/** @returns {Promise<ServerInfo>} */
export const fetchServerInfo = () => get('/server');

/** @param {boolean} includePrereleases @returns {Promise<UpdateCheck>} */
export const checkForUpdates = (includePrereleases) =>
  post('/server/updates/check', { includePrereleases });

/** @returns {Promise<{ download: DownloadState, steps: UpgradeStep[] }>} */
export const fetchDownload = () => get('/server/updates/download');

/** @param {string} version @returns {Promise<{ download: DownloadState }>} */
export const startDownload = (version) => post('/server/updates/download', { version });

/** @returns {Promise<{ download: DownloadState }>} */
export const removeDownload = () => del('/server/updates/download');
