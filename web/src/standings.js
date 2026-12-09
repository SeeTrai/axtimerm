// SPDX-License-Identifier: AGPL-3.0-only

// Season standings pages (phase-07 P7.3; rm's leaderboard pages): grouping the class board,
// rank change arrows, dropped events and the "season rank" line on driver rows. Pure functions.

import { pointsText } from './leaderboard.js';

/** @typedef {import('./api/seasons.js').StandingsEntry} StandingsEntry */
/** @typedef {import('./api/seasons.js').StandingsEvent} StandingsEvent */
/** @typedef {import('./api/events.js').SeasonRank} SeasonRank */

export const STANDINGS_BOARDS = Object.freeze(
  /** @type {const} */ ([
    { key: 'class', label: 'Class' },
    { key: 'pax', label: 'PAX' },
    { key: 'ladies', label: 'Ladies' },
    { key: 'rookie', label: 'Rookies' },
  ]),
);

/** @typedef {import('./api/seasons.js').StandingsBoardName} StandingsBoardName */

/**
 * The board named in the address, or the class board.
 * @param {unknown} value
 * @returns {StandingsBoardName}
 */
export function boardOf(value) {
  const found = STANDINGS_BOARDS.find((b) => b.key === value);
  return found ? found.key : 'class';
}

/**
 * The tabs to show: class and PAX always, ladies and rookies only when someone is on them (most
 * clubs have no rookie flags), or when the address asks for one.
 * @param {Partial<Record<StandingsBoardName, number>> | undefined} counts
 * @param {StandingsBoardName} current
 */
export const visibleBoards = (counts, current) =>
  STANDINGS_BOARDS.filter(
    (b) => b.key === 'class' || b.key === 'pax' || b.key === current || (counts?.[b.key] ?? 0) > 0,
  );

/**
 * An event id from the address (`?asOf=12`), or null for the whole season so far.
 * @param {unknown} value
 * @returns {number | null}
 */
export function asOfOf(value) {
  const n = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : 0;
  return n > 0 ? n : null;
}

/**
 * The class board in its groups, keeping the server's order (groups by name, entries by rank).
 * @param {readonly StandingsEntry[]} entries
 * @returns {{ key: string, entries: StandingsEntry[] }[]}
 */
export function classGroupsOf(entries) {
  /** @type {Map<string, StandingsEntry[]>} */
  const groups = new Map();
  for (const e of entries) {
    const list = groups.get(e.classKey);
    if (list) list.push(e);
    else groups.set(e.classKey, [e]);
  }
  return [...groups].map(([key, list]) => ({ key, entries: list }));
}

/**
 * How the rank moved since the previous counting event, as an arrow and a spoken label.
 * @param {Pick<StandingsEntry, 'rankChange' | 'priorRank'>} entry
 * @returns {{ text: string, label: string, dir: 'up' | 'down' | 'same' | 'new' }}
 */
export function rankChangeOf(entry) {
  if (entry.priorRank === null || entry.rankChange === null) {
    return { text: 'new', label: 'New this event', dir: 'new' };
  }
  const n = Math.abs(entry.rankChange);
  const places = n === 1 ? 'place' : 'places';
  if (entry.rankChange > 0) return { text: `▲${n}`, label: `Up ${n} ${places}`, dir: 'up' };
  if (entry.rankChange < 0) return { text: `▼${n}`, label: `Down ${n} ${places}`, dir: 'down' };
  return { text: '–', label: 'No change', dir: 'same' };
}

/**
 * One event cell: points, whether they were dropped, or nothing for an event missed.
 * @param {StandingsEntry} entry
 * @param {number} eventId
 * @returns {{ text: string, dropped: boolean } | null}
 */
export function eventCell(entry, eventId) {
  const e3 = entry.perEventE3[eventId];
  if (e3 === undefined) return null;
  return { text: pointsText(e3), dropped: entry.droppedEventIds.includes(eventId) };
}

/**
 * A short column heading for an event: "R3" plus the day ("May 1"), with the full name in the
 * title. Round numbers are the event's place among the counting events.
 * @param {StandingsEvent} event
 * @param {number} index 0-based place in the season.
 */
export function eventHeading(event, index) {
  const [y, m, d] = event.date.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return { short: `R${index + 1}`, day, title: `${event.name} (${event.date})` };
}

/**
 * The rules line under the page title: drops and qualifying.
 * @param {{ classMaxEvents: number, paxMaxEvents: number, eventsToQualify: number }} season
 * @param {StandingsBoardName} board The ladies and rookie boards follow the PAX maximum.
 */
export function rulesText(season, board) {
  const max = board === 'class' ? season.classMaxEvents : season.paxMaxEvents;
  const parts = [max > 0 ? `Best ${max} events count` : 'Every event counts'];
  if (season.eventsToQualify > 0) {
    parts.push(`${season.eventsToQualify} events to qualify`);
  }
  return parts.join(' · ');
}

/**
 * A driver's season place for their row on the results and announcer pages:
 * "Season: P2 in SS (19 pts) · P5 PAX (40 pts) · P1 Ladies", or '' when they aren't on a board. A
 * board the driver hasn't qualified on says so in its own brackets.
 * @param {SeasonRank | undefined} rank
 */
export function seasonRankText(rank) {
  if (!rank) return '';
  /** @param {number} e3 @param {boolean} qualified */
  const pts = (e3, qualified) => `(${pointsText(e3)} pts${qualified ? '' : ', not yet qualified'})`;
  const parts = [];
  if (rank.classRank !== null) {
    parts.push(
      `P${rank.classRank} in ${rank.classKey} ${pts(rank.classTotalE3, rank.classQualified)}`,
    );
  }
  if (rank.paxRank !== null) {
    parts.push(`P${rank.paxRank} PAX ${pts(rank.paxTotalE3, rank.paxQualified)}`);
  }
  const unqualified = (/** @type {boolean} */ q) => (q ? '' : ' (not yet qualified)');
  if (rank.ladiesRank) parts.push(`P${rank.ladiesRank} Ladies${unqualified(rank.ladiesQualified)}`);
  if (rank.rookieRank)
    parts.push(`P${rank.rookieRank} Rookies${unqualified(rank.rookieQualified)}`);
  if (parts.length === 0) return '';
  return `Season: ${parts.join(' · ')}`;
}
