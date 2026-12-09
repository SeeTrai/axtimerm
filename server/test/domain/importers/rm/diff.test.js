// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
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
  });
  const now = [
    { memberRmId: 'm1', driver: 'A Sample', classKey: 'ss', rank: 1, totalE3: 19000 },
    { memberRmId: 'm2', driver: 'B Sample', classKey: 'SS', rank: 3, totalE3: 17500 },
    { memberRmId: 'm3', driver: 'C Sample', classKey: 'SS', rank: 2, totalE3: 18000 },
  ];
  assert.deepEqual(diffStandings({ board: 'class', rm, now, changedMembers: new Set(['m2']) }), [
    {
      board: 'class',
      classKey: 'SS',
      driver: 'B Sample',
      field: 'rank',
      rm: 2,
      now: 3,
      reason: 'follows_events',
    },
    {
      board: 'class',
      classKey: 'SS',
      driver: 'B Sample',
      field: 'totalE3',
      rm: 18500,
      now: 17500,
      reason: 'follows_events',
    },
    {
      board: 'class',
      classKey: 'SS',
      driver: 'C Sample',
      field: 'rank',
      rm: null,
      now: 2,
      reason: 'unexplained',
    },
    {
      board: 'class',
      classKey: 'SS',
      driver: 'C Sample',
      field: 'totalE3',
      rm: null,
      now: 18000,
      reason: 'unexplained',
    },
  ]);
});
