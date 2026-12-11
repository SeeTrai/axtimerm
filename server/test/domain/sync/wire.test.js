// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  COMBINED_FIELDS,
  participantData,
  RESULT_FIELDS,
  runData,
} from '../../../src/domain/sync/wire.js';

test('an entry goes out with results-sheet fields only, whatever else it holds', () => {
  const entry = {
    id: 7,
    eventId: 1,
    memberId: 3,
    firstName: 'Ada',
    lastName: 'Lovelace',
    carNumber: '12',
    carYear: 1999,
    carMake: 'Mazda',
    carModel: 'Miata',
    carColor: 'red',
    className: 'ES',
    paxClass: '',
    paxIndexE4: 8170,
    isLadies: true,
    isFun: false,
    isRookie: false,
    runGroupId: 2,
    paid: true,
    notes: 'owes $40',
    externalId: 'msr-1',
    techNote: 'loose battery',
  };
  const data = participantData(entry, { bestMs: 45_123, rankClass: 1 });
  assert.deepEqual(
    Object.keys(data).sort(),
    [
      'firstName',
      'lastName',
      'carNumber',
      'carYear',
      'carMake',
      'carModel',
      'carColor',
      'className',
      'paxClass',
      'paxIndexE4',
      'isLadies',
      'isFun',
      'isRookie',
      'runGroupId',
      ...RESULT_FIELDS,
    ].sort(),
  );
  assert.equal(data.bestMs, 45_123);
  assert.equal(data.rankPax, 0, 'missing results are 0, as stored');
});

test('a run copies its splits and cone hits instead of sharing them', () => {
  const run = {
    id: 1,
    eventId: 1,
    participantId: 7,
    runNumber: 3,
    driverRunNumber: 2,
    session: 1,
    runGroupId: null,
    status: /** @type {const} */ ('F'),
    rawMs: 45_000,
    cones: 1,
    penalty: '',
    totalMs: 47_000,
    paxMs: 40_279,
    splits: [12_000],
    coneHits: [{ station: 3, cones: 1 }],
    finishedAt: 5,
    rankOverall: 1,
    rankClass: 1,
    rankPax: 1,
    rankOverallChange: 0,
    rankClassChange: 0,
    rankPaxChange: 0,
    timeOffBestMs: 0,
    timeOffPaxMs: 0,
  };
  const data = runData(run);
  assert.equal('eventId' in data, false);
  assert.equal('id' in data, false);
  assert.notEqual(data.splits, run.splits);
  assert.notEqual(data.coneHits[0], run.coneHits[0]);
  assert.deepEqual(data.coneHits, run.coneHits);
});

test('a day 2 entry adds only the listed combined fields and its day bests (P14.7)', () => {
  const entry = {
    firstName: 'Ada',
    lastName: 'L',
    carNumber: '1',
    carYear: null,
    carMake: '',
    carModel: '',
    carColor: '',
    className: 'SS',
    paxClass: '',
    paxIndexE4: 8000,
    isLadies: false,
    isFun: false,
    isRookie: false,
    runGroupId: null,
  };
  const combined = /** @type {any} */ ({
    combinedMs: 95_000,
    rankCombinedOverall: 1,
    dayBestsMs: [50_000, 45_000],
    dayBestsPaxMs: [40_000, 36_000],
    memberId: 3,
    previousDayParticipantId: 9,
  });
  const data = participantData(entry, {}, combined);
  const keys = Object.keys(data);
  for (const f of COMBINED_FIELDS) assert.ok(keys.includes(f), f);
  assert.equal(data.combinedMs, 95_000);
  assert.equal(data.combinedPaxMs, 0);
  assert.deepEqual(data.dayBestMs, [50_000, 45_000]);
  assert.deepEqual(data.dayBestPaxMs, [40_000, 36_000]);
  for (const leak of ['memberId', 'previousDayParticipantId', 'dayBestsMs']) {
    assert.equal(leak in data, false, leak);
  }
  assert.equal('combinedMs' in participantData(entry, {}), false, 'no combined fields off day 2+');
});
