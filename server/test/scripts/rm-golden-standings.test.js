// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { findPersonalData, personalStrings } from '../../../scripts/rm-golden-fixtures.js';
import {
  buildStandingsFixture,
  formatStandingsFixture,
  main,
} from '../../../scripts/rm-golden-standings.js';
import { tempDir } from '../helpers/tmp.js';

// A made-up season: two counting events, one that doesn't count, three members and a guest.
// Every name here is invented.
const ss = { name: 'SS', index: 0.82, paxClass: '' };
const fun = { name: 'Fun', index: 1, paxClass: '' };
const events = [
  {
    _id: 'e2',
    name: 'Round Two',
    dateInt: 20150510,
    season: 2015,
    countForPoints: true,
    classLeaderBoard: [
      {
        memberId: 'm1',
        axClass: 'SS',
        driver: 'Otto Fender',
        total: 19.5,
        totalwDrops: 19.5,
        rank: 1,
        priorRank: 1,
        eventCount: 2,
        event1: 10,
        event2: 9.5,
      },
      {
        memberId: 'm2',
        axClass: 'SS',
        driver: 'Zelda Quill',
        total: 9,
        totalwDrops: 9,
        rank: 2,
        priorRank: 2,
        eventCount: 1,
        event1: 9,
        event2: -1,
      },
    ],
    paxLeaderBoard: [
      {
        memberId: 'm1',
        axClass: null,
        driver: 'Otto Fender',
        total: 20,
        totalwDrops: 20,
        rank: 1,
        priorRank: 1,
        eventCount: 2,
        event1: 10,
        event2: 10,
      },
    ],
  },
  { _id: 'e1', name: 'Round One', dateInt: 20150412, season: 2015, countForPoints: true },
  { _id: 'e9', name: 'Practice', dateInt: 20150420, season: 2015, countForPoints: false },
];
const participants = [
  {
    _id: 'p1',
    eventId: 'e1',
    memberId: 'm1',
    axClass: ss,
    driver: { name: 'Otto Fender' },
    classPoints: 10,
    paxPoints: 10,
  },
  {
    _id: 'p2',
    eventId: 'e1',
    memberId: 'm2',
    axClass: ss,
    driver: { name: 'Zelda Quill' },
    classPoints: 9,
    paxPoints: 9,
  },
  {
    _id: 'p3',
    eventId: 'e2',
    memberId: 'm1',
    axClass: ss,
    driver: { name: 'Otto Fender' },
    classPoints: 9.5,
    paxPoints: 10,
  },
  {
    _id: 'p4',
    eventId: 'e2',
    memberId: 'm3',
    axClass: fun,
    driver: { name: 'Ivy Larkspur' },
    classPoints: 0,
    paxPoints: 0,
  },
  {
    _id: 'p5',
    eventId: 'e2',
    memberId: null,
    axClass: ss,
    driver: { name: 'Guest Driver' },
    classPoints: 8,
    paxPoints: 8,
  },
  {
    _id: 'p6',
    eventId: 'e9',
    memberId: 'm2',
    axClass: ss,
    driver: { name: 'Zelda Quill' },
    classPoints: 10,
    paxPoints: 10,
  },
];
const backup = {
  versions: { version: '2.3.7', dbVersion: '1.0.2' },
  events,
  seasons: [{ seasonYear: 2015, classMaxEvents: 8, paxMaxEvents: 8, eventsToQualify: 0 }],
  participants,
  runs: [],
  ttods: [],
  members: [
    { firstName: 'Otto', lastName: 'Fender', currentEmail: 'otto@example.com', cars: [] },
    { firstName: 'Zelda', lastName: 'Quill', currentEmail: '', cars: [] },
    { firstName: 'Ivy', lastName: 'Larkspur', currentEmail: '', cars: [] },
  ],
  clubs: [{ name: 'Example Sports Car Club', shortName: 'ESCC' }],
  users: [],
};

test('a season fixture: counting events in date order, numbered members, rm points in e3', () => {
  const f = buildStandingsFixture(backup, 2015, { name: 'demo' });
  assert.deepEqual(f.events, [
    { id: 1, date: 'e001' },
    { id: 2, date: 'e002' },
  ]);
  assert.deepEqual(f.season, { classMaxEvents: 8, paxMaxEvents: 8, eventsToQualify: 0 });
  assert.deepEqual(
    f.rows.map((r) => [r.eventId, r.memberId, r.name, r.className, r.isFun, r.classPointsE3]),
    [
      [1, 1, 'Driver 001', 'SS', false, 10_000],
      [1, 2, 'Driver 002', 'SS', false, 9000],
      [2, null, 'Non-member', 'SS', false, 8000],
      [2, 1, 'Driver 001', 'SS', false, 9500],
      [2, 3, 'Driver 003', 'Fun', true, 0],
    ],
  );
  assert.deepEqual(f.expected.class[0], {
    memberId: 1,
    classKey: 'SS',
    perEventE3: { 1: 10_000, 2: 9500 },
    totalE3: 19_500,
    totalWithDropsE3: 19_500,
    eventCount: 2,
    rank: 1,
    priorRank: 1,
  });
  assert.deepEqual(f.expected.class[1].perEventE3, { 1: 9000 }, 'a missed event (-1) is left out');
  assert.equal(f.expected.pax[0].classKey, '');
  assert.deepEqual(findPersonalData(f, personalStrings(backup)), []);
  assert.doesNotMatch(JSON.stringify(f), /Otto|Zelda|Round|2015-|20150/);
});

test('a last event without stored standings is refused', () => {
  const lastId = [...events].sort((a, b) => a.dateInt - b.dateInt).at(-1)._id;
  const bare = {
    ...backup,
    events: events.map((e) => (e._id === lastId ? { ...e, paxLeaderBoard: undefined } : e)),
  };
  assert.throws(() => buildStandingsFixture(bare, 2015, { name: 'demo' }), /no stored standings/);
});

test('a class key named after a person in the stored boards is caught', () => {
  const f = buildStandingsFixture(backup, 2015, { name: 'demo' });
  const stale = {
    ...f,
    expected: { ...f.expected, class: [{ ...f.expected.class[0], classKey: 'FENDER-CUP' }] },
  };
  assert.deepEqual(findPersonalData(stale, personalStrings(backup)), ['FENDER-CUP']);
});

test('main writes the fixture, one row per line, and refuses bad arguments', (t) => {
  const dir = tempDir(t);
  const write = (/** @type {string} */ name, /** @type {any[]} */ rows, lines = false) =>
    writeFileSync(
      path.join(dir, `${name}.json`),
      lines ? rows.map((r) => JSON.stringify(r)).join('\n') : JSON.stringify(rows),
    );
  writeFileSync(path.join(dir, 'versions.json'), JSON.stringify(backup.versions));
  write('events', backup.events, true);
  write('runs', [], true);
  for (const name of ['seasons', 'participants', 'ttods', 'members', 'clubs', 'users']) {
    write(name, /** @type {any} */ (backup)[name]);
  }
  const out = path.join(dir, 'out');
  t.mock.method(console, 'log', () => {});
  assert.equal(main([dir, '--list']), 0);
  assert.equal(main([dir, '--out', out, '--season', '2015=demo-season']), 0);
  const text = readFileSync(path.join(out, 'demo-season.json'), 'utf8');
  const f = buildStandingsFixture(backup, 2015, { name: 'demo-season' });
  assert.equal(text, formatStandingsFixture(f));
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(f)));
  t.mock.method(console, 'error', () => {});
  assert.equal(main([dir, '--out', out, '--season', '2015']), 1);
  assert.equal(main([dir]), 2);

  // A member whose last name is also a class name: refused until a person allows the label.
  write('members', [...backup.members, { firstName: 'Sam', lastName: 'Fun', cars: [] }]);
  assert.equal(main([dir, '--out', out, '--season', '2015=named-season']), 1);
  assert.equal(
    main([dir, '--out', out, '--season', '2015=named-season', '--allow-class', 'fun']),
    0,
  );
});
