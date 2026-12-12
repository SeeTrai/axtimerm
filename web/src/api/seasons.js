// SPDX-License-Identifier: AGPL-3.0-only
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

/**
 * Rescores every event of the season and recounts member totals (P7.2). Events with
 * settled results keep them.
 * @param {number} id
 * @returns {Promise<{ events: number, settled: number, members: number }>}
 */
export const recalcSeason = (id) => post(`/seasons/${id}/recalc`, {});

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

/**
 * One entry on a season board (phase-07 P7.3).
 * @typedef {object} StandingsEntry
 * @property {number} memberId
 * @property {string} name
 * @property {string} classKey Class group on the class board, '' on the PAX board.
 * @property {Record<string, number>} perEventE3 Points × 1000 by event id.
 * @property {number[]} droppedEventIds
 * @property {number} totalE3
 * @property {number} totalWithDropsE3
 * @property {number} eventCount
 * @property {boolean} qualified
 * @property {number} rank
 * @property {number | null} priorRank
 * @property {number | null} rankChange Positive moved up.
 */

/** @typedef {{ id: number, date: string, name: string }} StandingsEvent */
/** @typedef {'class' | 'pax' | 'ladies' | 'rookie'} StandingsBoardName */

/**
 * @typedef {object} StandingsBoard
 * @property {Pick<Season, 'id' | 'clubId' | 'year' | 'classMaxEvents' | 'paxMaxEvents' | 'eventsToQualify' | 'standingsTieRule'>} season
 * @property {StandingsBoardName} board
 * @property {number | null} asOf
 * @property {StandingsEvent[]} events Counting events up to `asOf`, in season order.
 * @property {StandingsEntry[]} entries In board order.
 * @property {Record<StandingsBoardName, number>} counts Entries on each board.
 */

/**
 * @param {number} id
 * @param {{ board?: StandingsBoardName, asOf?: number | null }} [options]
 * @returns {Promise<StandingsBoard>}
 */
export function getStandings(id, { board = 'class', asOf = null } = {}) {
  const query = new URLSearchParams({ board });
  if (asOf !== null) query.set('asOf', String(asOf));
  return get(`/seasons/${id}/standings?${query}`);
}

/**
 * Where the standings CSV downloads from (a plain link: the browser saves the file).
 * @param {number} id
 * @param {StandingsBoardName} board
 * @param {number | null} [asOf]
 */
export const standingsCsvUrl = (id, board, asOf = null) =>
  `/api/v1/seasons/${id}/standings.csv?board=${board}${asOf === null ? '' : `&asOf=${asOf}`}`;

/**
 * @param {number} memberId
 * @param {number} seasonId
 * @returns {Promise<{ member: { id: number, name: string }, events: StandingsEvent[], class: StandingsEntry[], pax: StandingsEntry | null, ladies: StandingsEntry | null, rookie: StandingsEntry | null }>}
 */
export const getMemberSeasonSummary = (memberId, seasonId) =>
  get(`/members/${memberId}/season-summary?seasonId=${seasonId}`);
