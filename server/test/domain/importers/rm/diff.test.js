// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  countStandings,
  csvCell,
  diffStandings,
  impliedConePenaltyMs,
  storedStandings,
} from '../../../../src/domain/importers/rm/diff.js';

/** @param {number} raw @param {number} cones @param {number} total @param {object} [o] */
const run = (raw, cones, total, o = {}) =>
  /** @type {import('../../../../src/domain/importers/rm/read.js').RmRun} */ ({
    id: 'r',
    eventId: 'e',
    participantId: 'p',
    runNumber: 1,
    driverRunNumber: 1,
    session: 1,
    runGroup: '',
    status: 'F',
    rawTime: raw,
    cones,
    coneHits: [],
    isDnf: false,
    isOff: false,
    getsRerun: false,
    splitTimes: [],
    finishedAt: null,
    stored: { totalTime: total, paxTime: 0 },
    ...o,
  });

test('the cone penalty rm scored with comes from runs with cones; float noise is ignored', () => {
  assert.equal(
    impliedConePenaltyMs([run(50, 1, 51), run(48.123, 2, 50.1230000001), run(47, 0, 47)]),
    1000,
  );
  assert.equal(impliedConePenaltyMs([run(50, 1, 52)]), 2000);
  assert.equal(impliedConePenaltyMs([run(50, 1, 51), run(50, 1, 52)]), null); // they disagree
  assert.equal(impliedConePenaltyMs([run(50, 0, 50)]), null); // nothing to go by
  // A DNF's total says nothing about the penalty.
  assert.equal(impliedConePenaltyMs([run(50, 1, 0, { isDnf: true })]), null);
  // A missing or damaged stored total (read as 0) is not a negative penalty.
  assert.equal(impliedConePenaltyMs([run(50, 1, 0)]), null);
  assert.equal(impliedConePenaltyMs([run(50, 1, 0), run(48, 1, 50)]), null);
});

test('CSV cells that a spreadsheet would run as a formula are guarded; plain numbers are not', () => {
  assert.equal(csvCell('-0.25'), '-0.25');
  assert.equal(csvCell('12'), '12');
  assert.equal(csvCell('-1+2'), "'-1+2");
  assert.equal(csvCell('=SUM(1)'), "'=SUM(1)");
  assert.equal(csvCell('+44 7700'), "'+44 7700");
});

test('standings: rm boards are read leniently; place and points differences are listed', () => {
  const rm = storedStandings(
    [
      { driver: 'A Sample', memberId: 'm1', axClass: 'SS', rank: 1, totalwDrops: 19 },
      { driver: 'B Sample', memberId: 'm2', axClass: 'SS', rank: 2, totalwDrops: 18.5 },
      { driver: 'No Member', memberId: '', axClass: 'SS', rank: 3, totalwDrops: 1 },
      null,
    ],
    'class',
  );
  assert.deepEqual(rm[1], {
    memberRmId: 'm2',
    driver: 'B Sample',
    classKey: 'SS',
    rank: 2,
    totalE3: 18500,
    eventPointsE3: new Map(),
  });
  const now = [
    { memberRmId: 'm1', driver: 'A Sample', classKey: 'ss', rank: 1, totalE3: 19000 },
    { memberRmId: 'm2', driver: 'B Sample', classKey: 'SS', rank: 3, totalE3: 17500 },
    { memberRmId: 'm3', driver: 'C Sample', classKey: 'SS', rank: 2, totalE3: 18000 },
  ];
  const changes = diffStandings({
    board: 'class',
    rm,
    now,
    pointsChanged: (id) => id === 'm2',
    memberIds: new Set(['m1', 'm2', 'm3']),
    storedPoints: () => new Map(),
  });
  assert.deepEqual(changes, [
    {
      board: 'class',
      classKey: 'SS',
      memberRmId: 'm2',
      driver: 'B Sample',
      field: 'rank',
      rm: 2,
      now: 3,
      reason: 'follows_events',
    },
    {
      board: 'class',
      classKey: 'SS',
      memberRmId: 'm2',
      driver: 'B Sample',
      field: 'totalE3',
      rm: 18500,
      now: 17500,
      reason: 'follows_events',
    },
    {
      board: 'class',
      classKey: 'SS',
      memberRmId: 'm3',
      driver: 'C Sample',
      field: 'rank',
      rm: null,
      now: 2,
      reason: 'unexplained',
    },
    {
      board: 'class',
      classKey: 'SS',
      memberRmId: 'm3',
      driver: 'C Sample',
      field: 'totalE3',
      rm: null,
      now: 18000,
      reason: 'unexplained',
    },
  ]);
});

test('standings: each difference says why', () => {
  const row = (/** @type {string} */ memberId, /** @type {object} */ o) => ({
    driver: `${memberId} Sample`,
    memberId,
    rank: 1,
    event1: 10,
    event2: -1,
    totalwDrops: 10,
    ...o,
  });
  const rm = storedStandings(
    [
      row('moved', { rank: 2 }),
      row('changed', { rank: 3 }),
      row('old', { rank: 4 }),
      row('puzzle', { rank: 5 }),
      row('merged-old', { rank: 6, driver: 'Merged  Sample' }),
      row('deleted', { rank: 7 }),
    ],
    'pax',
  );
  assert.deepEqual(rm[0].eventPointsE3, new Map([[1, 10_000]])); // -1 = didn't run
  const entry = (/** @type {string} */ id, /** @type {number} */ rank, totalE3 = 10_000) => ({
    memberRmId: id,
    driver: `${id} Sample`,
    classKey: '',
    rank,
    totalE3,
  });
  const changes = diffStandings({
    board: 'pax',
    rm,
    now: [
      entry('moved', 1),
      entry('changed', 3, 9000),
      entry('old', 4, 8000),
      entry('puzzle', 5, 7000),
      { ...entry('merged-new', 6), driver: 'merged sample' },
    ],
    pointsChanged: (id) => id === 'changed',
    memberIds: new Set(['moved', 'changed', 'old', 'puzzle', 'merged-new']),
    storedPoints: (id) => new Map([[1, [id === 'old' ? 8000 : 10_000]]]),
  });
  assert.deepEqual(changes.map((c) => [c.driver, c.field, c.rm, c.now, c.reason]).sort(), [
    ['changed Sample', 'totalE3', 10_000, 9000, 'follows_events'],
    ['deleted Sample', 'rank', 7, null, 'member_gone'],
    ['deleted Sample', 'totalE3', 10_000, null, 'member_gone'],
    ['moved Sample', 'rank', 2, 1, 'place_only'],
    ['old Sample', 'totalE3', 10_000, 8000, 'old_copy'],
    ['puzzle Sample', 'totalE3', 10_000, 7000, 'unexplained'],
  ]);
  // The merged member is found by name, so it matches and isn't listed.
});

test('standings: a gone member is not matched by name when two drivers share it', () => {
  const rm = storedStandings(
    [{ driver: 'Same Name', memberId: 'gone', rank: 1, totalwDrops: 10 }],
    'pax',
  );
  const now = ['a', 'b'].map((id) => ({
    memberRmId: id,
    driver: 'Same Name',
    classKey: '',
    rank: 1,
    totalE3: 10_000,
  }));
  const changes = diffStandings({
    board: 'pax',
    rm,
    now,
    pointsChanged: () => false,
    memberIds: new Set(['a', 'b']),
    storedPoints: () => new Map(),
  });
  assert.equal(changes.filter((c) => c.rm === null).length, 4);
  assert.equal(changes.filter((c) => c.reason === 'member_gone').length, 2);
});

test('standings: two drivers with the same name are counted apart', () => {
  const change = (
    /** @type {string} */ memberRmId,
    /** @type {'place_only' | 'old_copy'} */ reason,
  ) =>
    /** @type {import('../../../../src/domain/importers/rm/diff.js').StandingsChange} */ ({
      board: 'pax',
      classKey: '',
      memberRmId,
      driver: 'Same Name',
      field: 'rank',
      rm: 1,
      now: 2,
      reason,
    });
  const n = countStandings({
    seasonYear: 2015,
    eventName: '',
    missingEvents: [],
    changes: [change('a', 'old_copy'), change('b', 'place_only')],
  });
  assert.deepEqual([n.entries, n.points, n.placeOnly], [2, 1, 1]);
});
