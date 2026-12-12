// SPDX-License-Identifier: AGPL-3.0-only
import { post, upload } from './client.js';

/**
 * @typedef {object} RmImportWarning
 * @property {string} code
 * @property {string} message
 * @property {number} count
 * @property {string[]} examples
 */

/**
 * @typedef {object} RmPreviewClub
 * @property {string} rmId
 * @property {string} name
 * @property {string} shortName
 * @property {{ id: number, name: string, shortName: string } | null} importedAs
 * @property {number} members
 * @property {number} events
 * @property {number} runs
 * @property {string | null} firstDate
 * @property {string | null} lastDate
 * @property {number} conePenaltyEvents
 * @property {number} settledEvents Events of past seasons, which keep RM 2's results.
 */

/**
 * @typedef {object} RmPreview
 * @property {string} token Names the upload for the import.
 * @property {{ version: string, dbVersion: string, counts: Record<string, number>, warnings: RmImportWarning[], settledBefore: number, clubs: RmPreviewClub[] }} preview
 * @property {{ id: number, name: string, shortName: string }[]} clubs This install's clubs.
 */

/**
 * @typedef {object} RmImported
 * @property {{ rmId: string, clubId: number, name: string, shortName: string, created: boolean, counts: Record<string, { created: number, updated: number }> }[]} clubs
 * @property {RmImportWarning[]} warnings
 * @property {{ settled: string | null, events: number, eventsMatching: number, changes: number, reasons: Record<string, number>, differing: { eventId: number, date: string, name: string, drivers: number, changes: number, reasons: string[], conePenalty: { settingMs: number, scoredMs: number, usedMs: number } | null }[], standings: { seasonYear: number, missingEvents: number[], points: number, placeOnly: number, text: string }[] }} diff
 * @property {{ html: string, csv: string }} report File names of the comparison report.
 * @property {string | null} backup The backup made just before.
 */

/** @param {File} file @returns {Promise<RmPreview>} */
export const previewRmImport = (file) => upload('/rm-import/preview', file);

/**
 * @param {{ token: string, clubs: { rmId: string, target: 'new' | number }[], conePenalty: 'scored' | 'setting' }} body
 * @returns {Promise<RmImported>}
 */
export const applyRmImport = (body) => post('/rm-import/apply', body);

/** @param {string} name */
export const reportUrl = (name) => `/api/v1/rm-import/reports/${encodeURIComponent(name)}`;
