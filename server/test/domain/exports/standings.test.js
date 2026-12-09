// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pointsCell, standingsCsvRows } from '../../../src/domain/exports/standings.js';

test('points are written as plain numbers without trailing zeros', () => {
  for (const [e3, text] of [
    [0, '0'],
    [10_000, '10'],
    [9_500, '9.5'],
    [987_654, '987.654'],
    [1_050, '1.05'],
    [1_000_000, '1000'],
  ]) {
    assert.equal(pointsCell(/** @type {number} */ (e3)), text);
  }
});

/** @param {Partial<import('../../../src/domain/points/standings.js').StandingsEntry>} over */
const entry = (over) => ({
  memberId: 1,
  name: 'Ada Lane',
  classKey: 'SS',
  perEventE3: {},
  droppedEventIds: [],
  totalE3: 0,
  totalWithDropsE3: 0,
  eventCount: 0,
  qualified: true,
  rank: 1,
  priorRank: null,
  rankChange: null,
  ...over,
});

const events = [
  { id: 7, date: '2026-04-01', name: 'Round 1' },
  { id: 9, date: '2026-05-01', name: 'Round 2' },
];

test('class board CSV: a column per event, blanks for missed events, dropped events named', () => {
  const rows = standingsCsvRows({
    events,
    board: 'class',
    entries: [
      entry({
        perEventE3: { 7: 10_000, 9: 8_500 },
        droppedEventIds: [9],
        totalE3: 18_500,
        totalWithDropsE3: 10_000,
        eventCount: 2,
        priorRank: 2,
      }),
      entry({
        memberId: 2,
        name: '=cmd',
        perEventE3: { 9: 9_000 },
        totalE3: 9_000,
        totalWithDropsE3: 9_000,
        eventCount: 1,
        qualified: false,
        rank: 2,
      }),
    ],
  });
  assert.deepEqual(rows, [
    [
      'Class',
      'Rank',
      'Prior rank',
      'Driver',
      'Events',
      'Qualified',
      'Total with drops',
      'Total',
      '2026-04-01 Round 1',
      '2026-05-01 Round 2',
      'Dropped',
    ],
    ['SS', '1', '2', 'Ada Lane', '2', 'yes', '10', '18.5', '10', '8.5', '2026-05-01 Round 2'],
    ['SS', '2', '', '=cmd', '1', 'no', '9', '9', '', '9', ''],
  ]);
});

test('PAX board CSV has no class column', () => {
  const [header, row] = standingsCsvRows({
    events: [],
    board: 'pax',
    entries: [entry({ classKey: '' })],
  });
  assert.equal(header[0], 'Rank');
  assert.deepEqual(row, ['1', '', 'Ada Lane', '0', 'yes', '0', '0', '']);
});
