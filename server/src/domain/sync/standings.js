// SPDX-License-Identifier: AGPL-3.0-only

// The season standings RM sends the live server (live L14, conversion/sync-protocol.md "Season
// standings"). Like wire.js, it picks fields one by one and only what RM's standings page shows:
// never a member id, so a driver can't be followed across clubs or seasons by it.

import { PROTOCOL } from './wire.js';

/** The longest driver name live takes. */
export const MAX_NAME = 120;

/**
 * A counting event of the season, as the body names it.
 * @typedef {object} StandingsBodyEvent
 * @property {number} id Local id: used to line points up, never sent.
 * @property {string} date
 * @property {string} name
 * @property {number} eventNumber
 * @property {string | null} liveId Null when the event isn't published.
 */

/**
 * @typedef {object} WireStandingsEntry
 * @property {string} name
 * @property {string} classKey
 * @property {number} rank
 * @property {number | null} priorRank
 * @property {number} totalE3
 * @property {number} totalWithDropsE3
 * @property {number} eventCount
 * @property {boolean} qualified
 * @property {(number | null)[]} points One per event, in `events` order.
 * @property {number[]} dropped Indexes into `events`.
 */

/**
 * The body of `POST /api/v1/standings`, without `seq` (the sender adds it, so an unchanged
 * season hashes the same every time).
 * @typedef {object} StandingsBody
 * @property {number} protocol
 * @property {string} rmVersion
 * @property {string} epoch
 * @property {number} year
 * @property {{ name: string, classMaxEvents: number, paxMaxEvents: number, eventsToQualify: number }} season
 * @property {{ liveId: string | null, date: string, name: string, eventNumber: number }[]} events
 * @property {{ class: WireStandingsEntry[], pax: WireStandingsEntry[], ladies: WireStandingsEntry[], rookie: WireStandingsEntry[] }} boards
 */

/**
 * @param {object} input
 * @param {string} input.rmVersion
 * @param {string} input.epoch
 * @param {{ year: number, classMaxEvents: number, paxMaxEvents: number, eventsToQualify: number }} input.season
 * @param {readonly StandingsBodyEvent[]} input.events The season's counting events (any order).
 * @param {import('../points/standings.js').Standings} input.standings
 * @returns {StandingsBody}
 */
export function standingsBody({ rmVersion, epoch, season, events, standings }) {
  const byId = new Map(events.map((e) => [e.id, e]));
  // The standings' own event order is the season order; points and drops index into it.
  const order = standings.eventIds.filter((id) => byId.has(id));
  const index = new Map(order.map((id, i) => [id, i]));

  /** @param {import('../points/standings.js').StandingsEntry} e @returns {WireStandingsEntry} */
  const entry = (e) => ({
    // RM allows 60 + 60 character names (121 with the space); live takes at most 120.
    name: e.name.slice(0, MAX_NAME),
    classKey: e.classKey,
    rank: e.rank,
    priorRank: e.priorRank,
    totalE3: e.totalE3,
    totalWithDropsE3: e.totalWithDropsE3,
    eventCount: e.eventCount,
    qualified: e.qualified,
    points: order.map((id) => e.perEventE3[id] ?? null),
    dropped: e.droppedEventIds
      .map((id) => index.get(id))
      .filter((i) => i !== undefined)
      .sort((a, b) => a - b),
  });

  return {
    protocol: PROTOCOL,
    rmVersion,
    epoch,
    year: season.year,
    season: {
      // RM seasons have no name of their own: empty, and live shows the year.
      name: '',
      classMaxEvents: season.classMaxEvents,
      paxMaxEvents: season.paxMaxEvents,
      eventsToQualify: season.eventsToQualify,
    },
    events: order.map((id) => {
      const e = /** @type {StandingsBodyEvent} */ (byId.get(id));
      return { liveId: e.liveId, date: e.date, name: e.name, eventNumber: e.eventNumber };
    }),
    boards: {
      class: standings.class.map(entry),
      pax: standings.pax.map(entry),
      ladies: standings.ladies.map(entry),
      rookie: standings.rookie.map(entry),
    },
  };
}
