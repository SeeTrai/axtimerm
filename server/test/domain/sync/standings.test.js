// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_NAME, standingsBody } from '../../../src/domain/sync/standings.js';

/** @param {Partial<import('../../../src/domain/points/standings.js').StandingsEntry>} over */
const anEntry = (over) => ({
  memberId: 42,
  name: 'Sam Driver',
  classKey: 'SS',
  perEventE3: {},
  droppedEventIds: [],
  totalE3: 0,
  totalWithDropsE3: 0,
  eventCount: 0,
  qualified: false,
  rank: 1,
  priorRank: null,
  rankChange: null,
  ...over,
});

const season = { year: 2027, classMaxEvents: 1, paxMaxEvents: 2, eventsToQualify: 1 };
const events = [
  // Given out of order: the standings' own order decides.
  { id: 12, date: '2027-05-02', name: 'Round 2', eventNumber: 2, liveId: null },
  { id: 11, date: '2027-04-11', name: 'Opener', eventNumber: 1, liveId: 'live-11' },
];

test('a season goes out in event order, points lined up with events, without member ids', () => {
  const body = standingsBody({
    rmVersion: '3.1.0',
    epoch: 'ep-1',
    season,
    events,
    standings: {
      eventIds: [11, 12],
      class: [
        anEntry({
          perEventE3: { 11: 90000, 12: 100000 },
          droppedEventIds: [11],
          totalE3: 190000,
          totalWithDropsE3: 100000,
          eventCount: 2,
          qualified: true,
          priorRank: 2,
        }),
      ],
      pax: [anEntry({ classKey: '', perEventE3: { 12: 95000 }, totalE3: 95000, eventCount: 1 })],
      ladies: [],
      rookie: [],
    },
  });
  assert.deepEqual(body, {
    protocol: 1,
    rmVersion: '3.1.0',
    epoch: 'ep-1',
    year: 2027,
    season: { name: '', classMaxEvents: 1, paxMaxEvents: 2, eventsToQualify: 1 },
    events: [
      { liveId: 'live-11', date: '2027-04-11', name: 'Opener', eventNumber: 1 },
      { liveId: null, date: '2027-05-02', name: 'Round 2', eventNumber: 2 },
    ],
    boards: {
      class: [
        {
          name: 'Sam Driver',
          classKey: 'SS',
          rank: 1,
          priorRank: 2,
          totalE3: 190000,
          totalWithDropsE3: 100000,
          eventCount: 2,
          qualified: true,
          points: [90000, 100000],
          dropped: [0],
        },
      ],
      pax: [
        {
          name: 'Sam Driver',
          classKey: '',
          rank: 1,
          priorRank: null,
          totalE3: 95000,
          totalWithDropsE3: 0,
          eventCount: 1,
          qualified: false,
          points: [null, 95000],
          dropped: [],
        },
      ],
      ladies: [],
      rookie: [],
    },
  });
  assert.doesNotMatch(JSON.stringify(body), /memberId|rankChange|perEvent/);
});

test('a name longer than live takes is cut to 120 characters', () => {
  const long = `${'A'.repeat(60)} ${'B'.repeat(60)}`;
  const body = standingsBody({
    rmVersion: '3.1.0',
    epoch: 'ep-1',
    season,
    events,
    standings: {
      eventIds: [11, 12],
      class: [],
      pax: [anEntry({ name: long })],
      ladies: [],
      rookie: [],
    },
  });
  assert.equal(body.boards.pax[0].name, long.slice(0, MAX_NAME));
  assert.equal(MAX_NAME, 120);
});
