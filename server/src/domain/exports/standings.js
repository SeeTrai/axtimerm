// SPDX-License-Identifier: AGPL-3.0-only

// Season standings CSV (phase-07 P7.3; rm's leaderboard export). Pure: the API computes the
// standings and hands them in. One row per entry in board order, one column per counting event,
// and a Dropped column naming the events left out of the total. Columns are in docs/exports.md.

/** @typedef {import('../points/standings.js').StandingsEntry} StandingsEntry */
/** @typedef {'class' | 'pax' | 'ladies' | 'rookie'} StandingsBoard */

export const STANDINGS_BOARDS = /** @type {const} */ (['class', 'pax', 'ladies', 'rookie']);

/**
 * Points × 1000 as a plain number without trailing zeros: 10000 → "10", 9500 → "9.5",
 * 987654 → "987.654". Spreadsheets read it as a number.
 * @param {number} e3
 */
export function pointsCell(e3) {
  const whole = Math.floor(e3 / 1000);
  const part = String(e3 % 1000)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return part ? `${whole}.${part}` : String(whole);
}

/**
 * @param {object} input
 * @param {readonly { id: number, date: string, name: string }[]} input.events Counting events in season order.
 * @param {readonly StandingsEntry[]} input.entries One board, in board order.
 * @param {StandingsBoard} input.board
 * @returns {string[][]}
 */
export function standingsCsvRows({ events, entries, board }) {
  const label = (/** @type {{ date: string, name: string }} */ e) => `${e.date} ${e.name}`.trim();
  const byId = new Map(events.map((e) => [e.id, e]));
  const header = [
    ...(board === 'class' ? ['Class'] : []),
    'Rank',
    'Prior rank',
    'Driver',
    'Events',
    'Qualified',
    'Total with drops',
    'Total',
    ...events.map(label),
    'Dropped',
  ];
  const rows = entries.map((e) => [
    ...(board === 'class' ? [e.classKey] : []),
    String(e.rank),
    e.priorRank === null ? '' : String(e.priorRank),
    e.name,
    String(e.eventCount),
    e.qualified ? 'yes' : 'no',
    pointsCell(e.totalWithDropsE3),
    pointsCell(e.totalE3),
    ...events.map((ev) => (ev.id in e.perEventE3 ? pointsCell(e.perEventE3[ev.id]) : '')),
    e.droppedEventIds
      .map((id) => byId.get(id))
      .filter((ev) => ev !== undefined)
      .map(label)
      .join('; '),
  ]);
  return [header, ...rows];
}
