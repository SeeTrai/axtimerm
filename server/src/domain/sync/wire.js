// SPDX-License-Identifier: AGPL-3.0-only

// What RM sends the live server for each kind of change (phase-10, conversion/sync-protocol.md).
// Only what a public results sheet shows: never the member link, notes, payment, tech or any
// contact detail. Each function picks fields one by one, so a column added to the database later
// never leaks out by accident.

export const PROTOCOL = 1;

/**
 * @typedef {object} WireEventInput
 * @property {string} name
 * @property {string} date YYYY-MM-DD
 * @property {number} eventNumber
 * @property {string} locationName
 * @property {number} sessions
 * @property {number} currentSession
 * @property {number} conePenaltyMs
 * @property {number} maxRunsPerDriver
 */

/**
 * A day's multi-day event on the wire (phase-14 P14.7): the whole event's name and rules, this
 * day's number and every day in order with its live id (null for a day not published).
 * @typedef {{
 *   name: string, dayNumber: number, pointsFrom: 'combined' | 'each_day',
 *   missingDay: 'unranked' | 'after',
 *   days: readonly { liveId: string | null, date: string, name: string }[],
 * }} WireMultiDay
 */

/**
 * @param {WireEventInput} event
 * @param {{ seasonName: string, runGroups: readonly { id: number, name: string, color: string, label: string }[], multiDay?: WireMultiDay | null }} extra
 */
export function eventData(event, { seasonName, runGroups, multiDay = null }) {
  return {
    name: event.name,
    date: event.date,
    seasonName,
    eventNumber: event.eventNumber,
    locationName: event.locationName,
    conePenaltyMs: event.conePenaltyMs,
    maxRunsPerDriver: event.maxRunsPerDriver,
    sessions: event.sessions,
    currentSession: event.currentSession,
    runGroups: runGroups.map((g) => ({ id: g.id, name: g.name, color: g.color, label: g.label })),
    multiDay: multiDay && {
      name: multiDay.name,
      dayNumber: multiDay.dayNumber,
      pointsFrom: multiDay.pointsFrom,
      missingDay: multiDay.missingDay,
      days: multiDay.days.map((d) => ({ liveId: d.liveId, date: d.date, name: d.name })),
    },
  };
}

/**
 * The combined result fields an entry of day 2 or later carries (participants repo
 * COMBINED_COLUMNS, phase-14).
 */
export const COMBINED_FIELDS = /** @type {const} */ ([
  'combinedMs',
  'combinedPaxMs',
  'combinedDays',
  'rankCombinedOverall',
  'diffCombinedOverallMs',
  'diffPrevCombinedOverallMs',
  'rankCombinedPax',
  'diffCombinedPaxMs',
  'diffPrevCombinedPaxMs',
  'rankCombinedClass',
  'diffCombinedClassMs',
  'diffPrevCombinedClassMs',
  'combinedFlags',
]);

/**
 * @typedef {Partial<Record<(typeof COMBINED_FIELDS)[number], number>> & {
 *   dayBestsMs?: readonly number[], dayBestsPaxMs?: readonly number[],
 * }} WireCombinedInput
 */

/** The cached result fields an entry carries (participants repo RESULT_COLUMNS). */
export const RESULT_FIELDS = /** @type {const} */ ([
  'bestMs',
  'bestPaxMs',
  'totalRuns',
  'countedRuns',
  'totalCones',
  'totalDnfs',
  'totalReruns',
  'rankOverall',
  'diffOverallMs',
  'diffPrevOverallMs',
  'rankPax',
  'diffPaxMs',
  'diffPrevPaxMs',
  'paxPointsE3',
  'rankClass',
  'diffClassMs',
  'diffPrevClassMs',
  'classPointsE3',
]);

/**
 * @typedef {object} WireParticipantInput
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} carNumber
 * @property {number | null} carYear
 * @property {string} carMake
 * @property {string} carModel
 * @property {string} carColor
 * @property {string} className
 * @property {string} paxClass
 * @property {number} paxIndexE4
 * @property {boolean} isLadies
 * @property {boolean} isFun
 * @property {boolean} isRookie
 * @property {number | null} runGroupId
 */

/**
 * @param {WireParticipantInput} p
 * @param {Partial<Record<(typeof RESULT_FIELDS)[number], number>> | undefined} results
 * @param {WireCombinedInput | null} [combined] On day 2 or later of a multi-day event only:
 *   other entries carry no combined fields at all.
 */
export function participantData(p, results, combined = null) {
  /** @type {Record<string, unknown>} */
  const data = {
    firstName: p.firstName,
    lastName: p.lastName,
    carNumber: p.carNumber,
    carYear: p.carYear,
    carMake: p.carMake,
    carModel: p.carModel,
    carColor: p.carColor,
    className: p.className,
    paxClass: p.paxClass,
    paxIndexE4: p.paxIndexE4,
    isLadies: p.isLadies,
    isFun: p.isFun,
    isRookie: p.isRookie,
    runGroupId: p.runGroupId,
  };
  for (const f of RESULT_FIELDS) data[f] = results?.[f] ?? 0;
  if (combined) {
    for (const f of COMBINED_FIELDS) data[f] = combined[f] ?? 0;
    data.dayBestMs = [...(combined.dayBestsMs ?? [])];
    data.dayBestPaxMs = [...(combined.dayBestsPaxMs ?? [])];
  }
  return data;
}

/**
 * @typedef {object} WireRunInput
 * @property {number} participantId
 * @property {number} runNumber
 * @property {number} driverRunNumber
 * @property {number} session
 * @property {number | null} runGroupId
 * @property {'Q' | 'F'} status
 * @property {number} rawMs
 * @property {number} cones
 * @property {string} penalty
 * @property {number} totalMs
 * @property {number} paxMs
 * @property {readonly number[]} splits
 * @property {readonly { station: number, cones: number }[]} coneHits
 * @property {number | null} finishedAt
 * @property {number} rankOverall
 * @property {number} rankClass
 * @property {number} rankPax
 * @property {number} rankOverallChange
 * @property {number} rankClassChange
 * @property {number} rankPaxChange
 * @property {number} timeOffBestMs
 * @property {number} timeOffPaxMs
 */

/** @param {WireRunInput} r */
export function runData(r) {
  return {
    participantId: r.participantId,
    runNumber: r.runNumber,
    driverRunNumber: r.driverRunNumber,
    session: r.session,
    runGroupId: r.runGroupId,
    status: r.status,
    rawMs: r.rawMs,
    cones: r.cones,
    penalty: r.penalty,
    totalMs: r.totalMs,
    paxMs: r.paxMs,
    splits: [...r.splits],
    coneHits: r.coneHits.map((h) => ({ station: h.station, cones: h.cones })),
    finishedAt: r.finishedAt,
    rankOverall: r.rankOverall,
    rankClass: r.rankClass,
    rankPax: r.rankPax,
    rankOverallChange: r.rankOverallChange,
    rankClassChange: r.rankClassChange,
    rankPaxChange: r.rankPaxChange,
    timeOffBestMs: r.timeOffBestMs,
    timeOffPaxMs: r.timeOffPaxMs,
  };
}
