// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, patch, post } from './client.js';

/** @typedef {import('../../../server/src/domain/members/merge.js').MemberCar} MemberCar */
/** @typedef {import('../../../server/src/domain/members/merge.js').MemberContact} MemberContact */
/**
 * @typedef {import('../../../server/src/domain/members/merge.js').MergeableMember & {
 *   clubId: number, createdAt: number, updatedAt: number
 * }} Member
 */

/**
 * @param {number} clubId
 * @param {{ q?: string, limit?: number, offset?: number }} [query]
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<{ items: Member[], total: number }>}
 */
export function searchMembers(clubId, { q = '', limit = 50, offset = 0 } = {}, options) {
  const params = new URLSearchParams({ q, limit: String(limit), offset: String(offset) });
  return get(`/clubs/${clubId}/members?${params}`, options);
}

/** @param {number} clubId @param {object} body @returns {Promise<{ member: Member }>} */
export const createMember = (clubId, body) => post(`/clubs/${clubId}/members`, body);

/** @param {number} id @returns {Promise<{ member: Member }>} */
export const getMember = (id) => get(`/members/${id}`);

/**
 * One event on a member's history (server `MemberEventHistory`).
 * @typedef {object} MemberEvent
 * @property {number} eventId
 * @property {string} eventName
 * @property {string} date
 * @property {number} seasonId
 * @property {boolean} countsForPoints
 * @property {number} participantId
 * @property {string} className
 * @property {string} carNumber
 * @property {boolean} isFun
 * @property {number} classSize
 * @property {number} bestMs
 * @property {number} bestPaxMs
 * @property {number} totalRuns
 * @property {number} totalCones
 * @property {number} rankOverall
 * @property {number} rankClass
 * @property {number} rankPax
 * @property {number} classPointsE3
 * @property {number} paxPointsE3
 */

/** @param {number} id @returns {Promise<{ items: MemberEvent[] }>} */
export const memberEvents = (id) => get(`/members/${id}/events`);

/** @param {number} id @param {object} changes @returns {Promise<{ member: Member }>} */
export const updateMember = (id, changes) => patch(`/members/${id}`, changes);

/** @param {number} id */
export const deleteMember = (id) => del(`/members/${id}`);

/**
 * @param {number} clubId
 * @param {number} keepId
 * @param {number[]} mergeIds
 * @returns {Promise<{ member: Member }>}
 */
export const mergeMembers = (clubId, keepId, mergeIds) =>
  post(`/clubs/${clubId}/members/merge`, { keepId, mergeIds });

/**
 * @param {number} clubId
 * @param {{ number: string, className?: string, exceptId?: number }} query
 * @returns {Promise<{ inUse: boolean, uniquePerClass: boolean, items: { id: number, firstName: string, lastName: string, dedicatedClass: string }[] }>}
 */
export function numberInUse(clubId, { number, className = '', exceptId }) {
  const params = new URLSearchParams({ number, className });
  if (exceptId !== undefined) params.set('exceptId', String(exceptId));
  return get(`/clubs/${clubId}/members/number-in-use?${params}`);
}

/** The download address of the members CSV (a plain link, so the browser saves the file). */
export const membersExportUrl = (/** @type {number} */ clubId) =>
  `/api/v1/clubs/${clubId}/members/export.csv`;

/**
 * @typedef {object} ImportPreview
 * @property {string[]} headers
 * @property {string[]} sample The first data row.
 * @property {string} separator
 * @property {(string | null)[]} mapping
 * @property {{ id: string, label: string }[]} fields
 * @property {{ create: number, update: number, skip: number }} counts
 * @property {{ line: number, action: 'create' | 'update' | 'skip', name: string, memberId: number | null, changes: string[], reason: string, warnings: string[] }[]} items
 * @property {string} [mappingProblem] Set when the name columns aren't chosen yet; nothing is planned.
 */

/**
 * Preview an import: what each row of the file would do. Changes nothing.
 * @param {number} clubId
 * @param {{ csv: string, mapping?: (string | null)[] }} body
 * @returns {Promise<ImportPreview>}
 */
export const previewImport = (clubId, body) =>
  post(`/clubs/${clubId}/members/import?mode=preview`, body);

/**
 * @param {number} clubId
 * @param {{ csv: string, mapping: (string | null)[] }} body
 * @returns {Promise<{ counts: { create: number, update: number, skip: number } }>}
 */
export const applyImport = (clubId, body) =>
  post(`/clubs/${clubId}/members/import?mode=apply`, body);
