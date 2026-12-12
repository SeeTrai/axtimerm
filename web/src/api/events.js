// SPDX-License-Identifier: AGPL-3.0-only
import { del, get, patch, post, put, upload } from './client.js';

/**
 * @typedef {object} RunGroup
 * @property {number} id
 * @property {string} name
 * @property {string} color '#rrggbb'
 * @property {string} label
 * @property {number} sortOrder
 */

/**
 * @typedef {object} Event
 * @property {number} id
 * @property {number} clubId
 * @property {number} seasonId
 * @property {string} name
 * @property {string} date YYYY-MM-DD
 * @property {number} eventNumber
 * @property {boolean} countsForPoints
 * @property {string} locationName
 * @property {number} sessions
 * @property {number} currentSession
 * @property {number | null} currentRunGroupId
 * @property {number} conePenaltyMs
 * @property {number} maxRunsPerDriver
 * @property {number} numberOfSplits
 * @property {'basic' | 'advanced'} coneCounterMode
 * @property {boolean} uniqueNumberPerClass
 * @property {boolean} isLive
 * @property {boolean} hasCourseMap
 * @property {boolean} courseMapIsPdf
 * @property {string} courseDesigner
 * @property {number | null} multiDayId The multi-day event this is a day of.
 * @property {number} dayNumber Which day (1, 2, …); 0 when not a day of one.
 * @property {boolean} resultsSettled Results are kept as published: nothing scores them again.
 * @property {RunGroup[]} [runGroups] On single-event answers.
 */

/**
 * Days of one competition, added up into a combined result (phase-14).
 * @typedef {object} MultiDay
 * @property {number} id
 * @property {string} name
 * @property {'combined' | 'each_day'} pointsFrom
 * @property {'unranked' | 'after'} missingDay
 * @property {{ eventId: number, dayNumber: number, date: string, name: string }[]} days
 */

/** @typedef {{ registered: number, checkedIn: number, teched: number, paid: number }} EventCounts */

/** @param {number} clubId @param {{ seasonId?: number }} [filter] @returns {Promise<{ items: Event[] }>} */
export function listEvents(clubId, { seasonId } = {}) {
  return get(`/clubs/${clubId}/events${seasonId === undefined ? '' : `?seasonId=${seasonId}`}`);
}

/** @param {number} id @returns {Promise<{ event: Event, counts: EventCounts, multiDay: MultiDay | null }>} */
export const getEvent = (id) => get(`/events/${id}`);

/**
 * One driver on a combined board (phase-14 P14.5): this day's entry, or an earlier day's entry
 * for a driver who didn't come back (`dayNumber` says which day the entry is from).
 * @typedef {{
 *   id: number, dayNumber: number, carNumber: string, firstName: string, lastName: string,
 *   className: string, paxClass: string, isLadies: boolean, isFun: boolean,
 *   combinedMs: number, combinedPaxMs: number, combinedDays: number,
 *   rankCombinedOverall: number, diffCombinedOverallMs: number, diffPrevCombinedOverallMs: number,
 *   rankCombinedPax: number, diffCombinedPaxMs: number, diffPrevCombinedPaxMs: number,
 *   rankCombinedClass: number, diffCombinedClassMs: number, diffPrevCombinedClassMs: number,
 *   combinedFlags: number, dayBestsMs: number[], dayBestsPaxMs: number[],
 * }} CombinedLine
 * @typedef {{
 *   name: string, missingDay: 'unranked' | 'after',
 *   days: { eventId: number, dayNumber: number, name: string, date: string }[],
 *   lines: CombinedLine[],
 * }} CombinedBoard
 */

/** @param {number} id @returns {Promise<{ board: CombinedBoard | null }>} */
export const getCombined = (id) => get(`/events/${id}/combined`);

/** @param {number} clubId @param {object} body @returns {Promise<{ event: Event }>} */
export const createEvent = (clubId, body) => post(`/clubs/${clubId}/events`, body);

/** @param {number} id @param {object} changes @returns {Promise<{ event: Event }>} */
export const updateEvent = (id, changes) => patch(`/events/${id}`, changes);

/**
 * Add next day: a copy of this day's setup as the next day.
 * @param {number} id
 * @param {{ name?: string, date?: string, multiDayName?: string, carryEntries?: boolean, keepPaid?: boolean, keepTech?: boolean }} body
 * @returns {Promise<{ event: Event, multiDay: MultiDay, carried: { created: number, linked: number, skipped: { name: string, carNumber: string, reason: string }[] } | null }>}
 */
export const addNextDay = (id, body) => post(`/events/${id}/next-day`, body);

/**
 * Link this event as the day after an earlier one.
 * @param {number} id
 * @param {{ previousEventId: number, multiDayName?: string }} body
 * @returns {Promise<{ multiDay: MultiDay }>}
 */
export const linkDay = (id, body) => post(`/events/${id}/multi-day`, body);

/**
 * @param {number} id
 * @param {{ name?: string, pointsFrom?: string, missingDay?: string }} changes
 * @returns {Promise<{ multiDay: MultiDay }>}
 */
export const updateMultiDay = (id, changes) => patch(`/events/${id}/multi-day`, changes);

/** @param {number} id @returns {Promise<{ multiDay: MultiDay | null, linksChanged: number }>} */
export const unlinkDay = (id) => del(`/events/${id}/multi-day`);

/** @param {number} id @param {string} name The event's name, repeated to confirm. */
export const deleteEvent = (id, name) => del(`/events/${id}?confirm=${encodeURIComponent(name)}`);

/**
 * @param {number} id
 * @param {{ id?: number, name: string, color: string, label: string }[]} runGroups
 * @returns {Promise<{ items: RunGroup[] }>}
 */
export const replaceRunGroups = (id, runGroups) => put(`/events/${id}/run-groups`, { runGroups });

/** @param {number} id @param {boolean} [replace] @returns {Promise<{ event: Event }>} */
export const goLive = (id, replace = false) => post(`/events/${id}/live`, { replace });

/** @param {number} id @returns {Promise<{ event: Event }>} */
export const endLive = (id) => del(`/events/${id}/live`);

/**
 * @param {number} id
 * @param {number} session
 * @param {number | null} runGroupId
 * @returns {Promise<{ event: Event }>}
 */
export const setSession = (id, session, runGroupId) =>
  post(`/events/${id}/session`, { session, runGroupId });

/** @param {number} id @param {File} file @returns {Promise<{ event: Event }>} */
export const uploadCourseMap = (id, file) => upload(`/events/${id}/course-map`, file);

/** @param {number} id */
export const deleteCourseMap = (id) => del(`/events/${id}/course-map`);

/** Where the course map is served (a plain link opens it). */
export const courseMapUrl = (/** @type {number} */ id) => `/api/v1/events/${id}/course-map`;

/**
 * Run groups by class (P3.5).
 * @typedef {object} ClassRunGroups
 * @property {{ className: string, runGroupId: number }[]} items
 * @property {RunGroup[]} runGroups
 * @property {{ name: string, paxClass: string }[]} classes The season's classes.
 * @property {{ byClass: Record<string, number>, byGroup: Record<string, number> }} counts
 */

/** @param {number} id @returns {Promise<ClassRunGroups>} */
export const getClassRunGroups = (id) => get(`/events/${id}/class-run-groups`);

/**
 * @param {number} id
 * @param {{ className: string, runGroupId: number }[]} items
 * @returns {Promise<ClassRunGroups>}
 */
export const saveClassRunGroups = (id, items) => put(`/events/${id}/class-run-groups`, { items });

/**
 * Save the assignments and move registered drivers into their class's run group, in one step.
 * @param {number} id
 * @param {{ className: string, runGroupId: number }[]} items
 * @returns {Promise<ClassRunGroups & { changed: number }>}
 */
export const applyClassRunGroups = (id, items) =>
  post(`/events/${id}/class-run-groups/apply`, { items });

/**
 * Where the results exports download from (P6.6). The CSV and HTML need `results.publish`.
 * @param {number} id
 */
export const exportUrls = (id) => ({
  /** @param {'overall' | 'pax' | 'class' | 'combined-overall' | 'combined-pax' | 'combined-class'} board @param {'combined' | 'separate'} penaltyColumn */
  resultsCsv: (board, penaltyColumn) =>
    `/api/v1/events/${id}/export.csv?board=${board}&penaltyColumn=${penaltyColumn}`,
  runsCsv: `/api/v1/events/${id}/runs.csv`,
  html: `/api/v1/events/${id}/export.html`,
});

/**
 * A member's season place as of an event (phase-07 P7.3).
 * @typedef {object} SeasonRank
 * @property {number} participantId
 * @property {string} classKey
 * @property {number | null} classRank
 * @property {number} classTotalE3
 * @property {number | null} paxRank
 * @property {number} paxTotalE3
 * @property {number | null} ladiesRank
 * @property {boolean} ladiesQualified
 * @property {number | null} rookieRank
 * @property {boolean} rookieQualified
 * @property {boolean} classQualified
 * @property {boolean} paxQualified
 */

/** @param {number} id @returns {Promise<{ seasonId: number, items: SeasonRank[] }>} */
export const getSeasonRanks = (id) => get(`/events/${id}/season-ranks`);
