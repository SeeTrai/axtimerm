// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  asOfOf,
  boardOf,
  classGroupsOf,
  eventCell,
  eventHeading,
  rankChangeOf,
  rulesText,
  seasonRankText,
  visibleBoards,
} from '../../../web/src/standings.js';

/** @param {Partial<import('../../../web/src/api/seasons.js').StandingsEntry>} over */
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

test('the as-of event comes from the address only when it is a plain id', () => {
  assert.equal(asOfOf('12'), 12);
  for (const bad of [undefined, '', '0', '-1', '1e3', 'abc', ['12'], '1234567890']) {
    assert.equal(asOfOf(bad), null, String(bad));
  }
});

test('the class board groups keep the server order', () => {
  const groups = classGroupsOf([
    entry({ classKey: 'AS', memberId: 1 }),
    entry({ classKey: 'AS', memberId: 2 }),
    entry({ classKey: 'SS', memberId: 3 }),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.key, g.entries.map((e) => e.memberId)]),
    [
      ['AS', [1, 2]],
      ['SS', [3]],
    ],
  );
});

test('rank changes read as arrows with a spoken label', () => {
  assert.deepEqual(rankChangeOf({ priorRank: null, rankChange: null }), {
    text: 'new',
    label: 'New this event',
    dir: 'new',
  });
  assert.deepEqual(rankChangeOf({ priorRank: 3, rankChange: 2 }), {
    text: '▲2',
    label: 'Up 2 places',
    dir: 'up',
  });
  assert.deepEqual(rankChangeOf({ priorRank: 1, rankChange: -1 }), {
    text: '▼1',
    label: 'Down 1 place',
    dir: 'down',
  });
  assert.equal(rankChangeOf({ priorRank: 2, rankChange: 0 }).dir, 'same');
});

test('event cells show points, mark dropped ones, and are empty for missed events', () => {
  const e = entry({ perEventE3: { 7: 10_000, 9: 9_500 }, droppedEventIds: [9] });
  assert.deepEqual(eventCell(e, 7), { text: '10', dropped: false });
  assert.deepEqual(eventCell(e, 9), { text: '9.5', dropped: true });
  assert.equal(eventCell(e, 8), null);
});

test('event headings are round numbers with the day; the full name goes in the title', () => {
  assert.deepEqual(eventHeading({ id: 1, date: '2026-05-01', name: 'Spring Opener' }, 0), {
    short: 'R1',
    day: 'May 1',
    title: 'Spring Opener (2026-05-01)',
  });
});

test('the rules line says how many events count and how many qualify', () => {
  const season = { classMaxEvents: 6, paxMaxEvents: 0, eventsToQualify: 4 };
  assert.equal(rulesText(season, 'class'), 'Best 6 events count · 4 events to qualify');
  assert.equal(rulesText(season, 'pax'), 'Every event counts · 4 events to qualify');
  assert.equal(rulesText({ ...season, eventsToQualify: 0 }, 'pax'), 'Every event counts');
});

test('a driver row’s season line names both boards and says when not yet qualified', () => {
  const rank = {
    participantId: 1,
    classKey: 'SS',
    classRank: 2,
    classTotalE3: 19_000,
    paxRank: 5,
    paxTotalE3: 40_500,
    ladiesRank: null,
    ladiesQualified: false,
    rookieRank: null,
    rookieQualified: false,
    classQualified: true,
    paxQualified: true,
  };
  assert.equal(seasonRankText(rank), 'Season: P2 in SS (19 pts) · P5 PAX (40.5 pts)');
  assert.equal(
    seasonRankText({ ...rank, paxRank: null, classQualified: false }),
    'Season: P2 in SS (19 pts, not yet qualified)',
  );
  // A class change splits the class entries, so the PAX board can be qualified when a class isn't.
  assert.equal(
    seasonRankText({ ...rank, classQualified: false }),
    'Season: P2 in SS (19 pts, not yet qualified) · P5 PAX (40.5 pts)',
  );
  assert.equal(seasonRankText({ ...rank, classRank: null, paxRank: null }), '');
  assert.equal(seasonRankText(undefined), '');
  assert.equal(
    seasonRankText({ ...rank, ladiesRank: 1, ladiesQualified: true, rookieRank: 3 }),
    'Season: P2 in SS (19 pts) · P5 PAX (40.5 pts) · P1 Ladies · P3 Rookies (not yet qualified)',
  );
});

test('boards: the address picks one; ladies and rookies show only when someone is on them', () => {
  assert.equal(boardOf('rookie'), 'rookie');
  assert.equal(boardOf('overall'), 'class');
  assert.equal(boardOf(undefined), 'class');
  const keys = (/** @type {any} */ counts, /** @type {any} */ current) =>
    visibleBoards(counts, current).map((b) => b.key);
  assert.deepEqual(keys({ class: 3, pax: 3, ladies: 0, rookie: 0 }, 'class'), ['class', 'pax']);
  assert.deepEqual(keys({ class: 3, pax: 3, ladies: 2, rookie: 0 }, 'class'), [
    'class',
    'pax',
    'ladies',
  ]);
  assert.deepEqual(keys(undefined, 'rookie'), ['class', 'pax', 'rookie']);
});
