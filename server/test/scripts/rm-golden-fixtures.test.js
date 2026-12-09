// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildGoldenFixture,
  findPersonalData,
  formatFixture,
  main,
  personalStrings,
  readRmBackup,
} from '../../../scripts/rm-golden-fixtures.js';
import { tempDir } from '../helpers/tmp.js';

// A made-up two-driver rm backup. Every name here is invented.
const axClass = { name: 'STR', index: 0.849, paxClass: '', isLadies: false };
const ladiesClass = { name: 'STRL', index: 0.849, paxClass: '', isLadies: true };
const event = {
  _id: 'e1',
  name: 'Spring Sprint',
  date: '04/12/2015',
  dateInt: 20150412,
  season: 2015,
  conePenalty: 2,
  maxRunsPerDriver: 0,
  sessions: 1,
  location: { name: 'Example Lot' },
};
const participants = [
  {
    _id: 'b2',
    eventId: 'e1',
    axClass: ladiesClass,
    driver: { name: 'Zelda Quill', carNumber: '7', car: 'Blue Hatch' },
    bestTime: 50.5,
    bestPaxTime: 42.874,
    rankOverall: 2,
  },
  {
    _id: 'a1',
    eventId: 'e1',
    axClass,
    driver: { name: 'Otto Fender', carNumber: '12', car: 'Red Coupe' },
    bestTime: 47.123,
    bestPaxTime: 40.007,
    rankOverall: 1,
    totalCountedRuns: 2,
  },
];
const run = (/** @type {Record<string, any>} */ fields) => ({
  eventId: 'e1',
  status: 'F',
  cones: 0,
  isDnf: false,
  isOff: false,
  getsRerun: false,
  splitTimes: [],
  axClass,
  ...fields,
});
const runs = [
  run({
    _id: 'r3',
    participantId: 'a1',
    runNumber: 3,
    rawTime: 45.123,
    cones: 1,
    totalTime: 47.123,
    paxTime: 40.007,
  }),
  run({
    _id: 'r1',
    participantId: 'a1',
    runNumber: 1,
    rawTime: 48.2,
    isDnf: true,
    totalTime: 48.2,
    paxTime: 40.921,
  }),
  run({
    _id: 'r2',
    participantId: 'b2',
    runNumber: 2,
    rawTime: 50.5,
    totalTime: 50.5,
    paxTime: 42.874,
    axClass: ladiesClass,
  }),
  run({
    _id: 'r4',
    participantId: 'gone',
    runNumber: 4,
    rawTime: 60,
    totalTime: 60,
    paxTime: 50.94,
  }),
];
const backup = {
  versions: { version: '2.3.7', dbVersion: '1.0.2' },
  events: [event],
  seasons: [
    {
      seasonYear: 2015,
      classPoints: [
        { position: 2, points: 9 },
        { position: 1, points: 10 },
      ],
      paxPoints: [{ position: 1, points: 10 }],
      minimumClassParticipationPoints: 1,
      minimumPaxParticipationPoints: 1,
    },
  ],
  participants,
  runs,
  ttods: [
    {
      eventId: 'e1',
      ttod: { driver: 'Otto Fender', carNumber: '12', car: 'Red Coupe', time: 47.123 },
      coneKiller: { driver: 'Otto Fender', carNumber: '12', car: 'Red Coupe', count: 1 },
      fun: { driver: '-', carNumber: '-', car: '-', time: 0 },
    },
  ],
  members: [
    { firstName: 'Otto', lastName: 'Fender', currentEmail: 'otto@example.com', cars: [] },
    { firstName: 'Zelda', lastName: 'Quill', currentEmail: '', cars: [{ make: 'Hatchco' }] },
  ],
  clubs: [{ name: 'Example Sports Car Club', shortName: 'ESCC' }],
  users: [],
};

test('participants keep rm creation order and get generated names, numbers and ids', () => {
  const fixture = buildGoldenFixture(backup, 'e1', { name: 'demo' });
  assert.deepEqual(
    fixture.participants.map((p) => [p.id, p.firstName, p.lastName, p.carNumber, p.carDesc]),
    [
      ['p001', 'Driver', '001', '1', ''],
      ['p002', 'Driver', '002', '2', ''],
    ],
  );
  assert.equal(fixture.participants[0].paxIndexE4, 8490);
  assert.equal(fixture.participants[1].isLadies, true);
});

test('runs are converted to integer ms with one penalty field, and orphans are dropped', () => {
  const fixture = buildGoldenFixture(backup, 'e1', { name: 'demo' });
  assert.deepEqual(
    fixture.runs.map((r) => [r.id, r.participantId, r.runNumber, r.rawMs, r.cones, r.penalty]),
    [
      ['r0001', 'p001', 1, 48200, 0, 'dnf'],
      ['r0002', 'p002', 2, 50500, 0, ''],
      ['r0003', 'p001', 3, 45123, 1, ''],
    ],
  );
  assert.deepEqual(fixture.expected.runs[2], {
    id: 'r0003',
    driverRunNumber: 0,
    totalMs: 47123,
    paxMs: 40007,
  });
  assert.match(fixture.notes.join(' '), /1 run\(s\) without a participant/);
  assert.equal(fixture.eventRules.conePenaltyMs, 2000);
});

test('expected results, points tables and TTODs come from what rm stored', () => {
  const fixture = buildGoldenFixture(backup, 'e1', { name: 'demo' });
  const otto = fixture.expected.participants[0];
  assert.equal(otto.bestMs, 47123);
  assert.equal(otto.rankOverall, 1);
  assert.equal(otto.totalCountedRuns, 2);
  assert.deepEqual(fixture.seasonRules.classPoints, [10, 9]);
  assert.deepEqual(fixture.expected.stats, {
    ttod: { participantId: 'p001', ms: 47123 },
    coneKiller: { participantId: 'p001', count: 1 },
    fun: { participantId: null, ms: 0 },
  });
});

test('the cone penalty rm actually used wins over an edited event setting', () => {
  const edited = { ...backup, events: [{ ...event, conePenalty: 1 }] };
  const fixture = buildGoldenFixture(edited, 'e1', { name: 'demo' });
  assert.equal(fixture.eventRules.conePenaltyMs, 2000);
  assert.match(fixture.notes.join(' '), /setting says 1000 ms/);
});

test('the fixture carries nothing personal from the backup', () => {
  const fixture = buildGoldenFixture(backup, 'e1', { name: 'demo' });
  const text = formatFixture(fixture);
  for (const word of ['Otto', 'Fender', 'Zelda', 'Quill', 'Coupe', 'Example', 'Spring', '2015']) {
    assert.ok(!text.includes(word), `${word} leaked`);
  }
  assert.deepEqual(findPersonalData(fixture, personalStrings(backup)), []);
});

test('findPersonalData reports names and email addresses but not generated words', () => {
  const personal = personalStrings(backup);
  assert.deepEqual(
    findPersonalData(
      { a: 'otto fender', b: ['x@y.z', 'Driver', '012'], c: { d: 'Hatchco' } },
      personal,
    ),
    ['otto fender', 'x@y.z', 'Hatchco'],
  );
});

test('a class label with a personal name inside it is reported', () => {
  const personal = personalStrings(backup);
  assert.deepEqual(
    findPersonalData(
      // HATCH is a word from a car ("Blue Hatch"), not a name, so a class may use it.
      {
        participants: [{ className: 'FENDER-CUP' }, { className: 'HATCH' }],
        notes: ['Fender'],
      },
      personal,
    ),
    ['FENDER-CUP', 'Fender'],
  );
  const named = {
    ...backup,
    participants: [{ ...participants[1], axClass: { ...axClass, name: 'FENDER-CUP' } }],
  };
  const fixture = buildGoldenFixture(named, 'e1', { name: 'demo' });
  assert.deepEqual(findPersonalData(fixture, personalStrings(named)), ['FENDER-CUP']);
});

test('formatFixture writes valid JSON with one row per line', () => {
  const fixture = buildGoldenFixture(backup, 'e1', { name: 'demo' });
  const text = formatFixture(fixture);
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(fixture)));
  assert.ok(text.split('\n').some((line) => line.trim().startsWith('{"id":"r0002"')));
});

test('main reads array and line-delimited files and writes the named fixture', (t) => {
  const dir = tempDir(t);
  const write = (/** @type {string} */ name, /** @type {any[]} */ rows, lines = false) =>
    writeFileSync(
      path.join(dir, `${name}.json`),
      lines ? rows.map((r) => JSON.stringify(r)).join('\n') : JSON.stringify(rows),
    );
  writeFileSync(path.join(dir, 'versions.json'), JSON.stringify(backup.versions));
  write('events', backup.events, true);
  write('runs', backup.runs, true);
  for (const name of ['seasons', 'participants', 'ttods', 'members', 'clubs', 'users']) {
    write(name, /** @type {any} */ (backup)[name]);
  }
  assert.equal(readRmBackup(dir).runs.length, 4);

  const out = path.join(dir, 'out');
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(main([dir, '--out', out, '--event', '2015-04-12=demo-01']), 0);
  assert.equal(log.mock.callCount() > 0, true);
  const fixture = JSON.parse(readFileSync(path.join(out, 'demo-01.json'), 'utf8'));
  assert.equal(fixture.fixture, 'demo-01');
  assert.equal(fixture.runs.length, 3);

  t.mock.method(console, 'error', () => {});
  assert.equal(main([dir, '--out', out, '--event', '1999-01-01=nope']), 1);
  assert.equal(main([dir]), 2);
});
