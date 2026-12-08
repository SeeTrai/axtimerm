// SPDX-License-Identifier: GPL-3.0-only
import { del, get, patch, post, put } from './client.js';

/**
 * @typedef {object} Season
 * @property {number} id
 * @property {number} clubId
 * @property {number} year
 * @property {number} conePenaltyMs
 * @property {number} totalEvents
 * @property {number} classMaxEvents
 * @property {number} paxMaxEvents
 * @property {number} eventsToQualify
 * @property {'table' | 'besttimediffpct'} classPointsMethod
 * @property {'best' | 'sum_best_per_session' | 'sum_all'} timeCalcMethod
 * @property {number} minClassPoints
 * @property {number} minPaxPoints
 * @property {'rm' | 'finishes'} standingsTieRule
 */

/**
 * @typedef {object} SeasonClass
 * @property {string} name
 * @property {string} paxClass
 * @property {number} paxIndexE4
 * @property {string} category
 * @property {string} description
 * @property {boolean} isLadies
 * @property {boolean} isStock
 * @property {boolean} isFun
 * @property {boolean} includeInPoints
 */

/** @typedef {{ class: number[], pax: number[] }} PointsTables */
/** @typedef {{ id: string, name: string, source: string, classCount: number }} ClassPreset */

/** @param {number} clubId @returns {Promise<{ items: Season[] }>} */
export const listSeasons = (clubId) => get(`/clubs/${clubId}/seasons`);

/**
 * @param {number} clubId
 * @param {{ year: number, preset?: string, copyFromSeasonId?: number }} body
 * @returns {Promise<{ season: Season }>}
 */
export const createSeason = (clubId, body) => post(`/clubs/${clubId}/seasons`, body);

/** @param {number} id @param {Partial<Season>} changes @returns {Promise<{ season: Season }>} */
export const updateSeason = (id, changes) => patch(`/seasons/${id}`, changes);

/** @param {number} id */
export const deleteSeason = (id) => del(`/seasons/${id}`);

/** @param {number} id @returns {Promise<{ items: SeasonClass[] }>} */
export const listClasses = (id) => get(`/seasons/${id}/classes`);

/** @param {number} id @param {SeasonClass[]} classes @returns {Promise<{ items: SeasonClass[] }>} */
export const replaceClasses = (id, classes) => put(`/seasons/${id}/classes`, { classes });

/** @param {number} id @returns {Promise<{ pointsTables: PointsTables }>} */
export const getPointsTables = (id) => get(`/seasons/${id}/points-tables`);

/** @param {number} id @param {PointsTables} tables @returns {Promise<{ pointsTables: PointsTables }>} */
export const replacePointsTables = (id, tables) => put(`/seasons/${id}/points-tables`, tables);

/** @returns {Promise<{ items: ClassPreset[] }>} */
export const listClassPresets = () => get('/class-presets');
