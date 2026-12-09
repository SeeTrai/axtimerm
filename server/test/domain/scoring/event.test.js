// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { diffResults, scoreEvent } from '../../../src/domain/scoring/event.js';
import { aRun } from '../../builders.js';

/** @type {import('../../../src/domain/scoring/types.js').SeasonRules} */
const seasonRules = {
  classPoints: [10, 9],
  paxPoints: [10, 9],
  classMethod: 'table',
  minClassPoints: 1,
  minPaxPoints: 1,
};
const eventRules = { conePenaltyMs: 2000, maxRuns: 0 };

/**
 * @param {number} id
 * @param {Partial<import('../../../src/domain/scoring/event.js').ParticipantInput>} [more]
 */
const entry = (id, more = {}) => ({
  id,
  carNumber: String(id),
  className: 'SS',
  paxClass: '',
  paxIndexE4: 8570,
  isLadies: false,
  isFun: false,
  ...more,
});

function smallEvent() {
  return {
    participants: [entry(1), entry(2), entry(3, { className: 'STR', isLadies: true })],
    runs: [
      aRun({ id: 11, participantId: 1, runNumber: 1, rawMs: 46000, cones: 1 }),
      aRun({ id: 12, participantId: 2, runNumber: 2, rawMs: 45000 }),
      aRun({ id: 13, participantId: 3, runNumber: 3, rawMs: 47000, penalty: 'rerun' }),
      aRun({ id: 14, participantId: 3, runNumber: 4, rawMs: 44000 }),
      aRun({ id: 15, participantId: 1, runNumber: 5, rawMs: 0, status: 'Q' }),
    ],
    eventRules,
    seasonRules,
  };
}

test('scoreEvent scores runs, totals, ranks and stats in one pass', () => {
  const { participants, runs, stats } = scoreEvent(smallEvent());
  assert.deepEqual(
    runs.map((r) => [r.id, r.driverRunNumber, r.totalMs, r.paxMs]),
    [
      [11, 1, 48000, 41136],
      [12, 1, 45000, 38565],
      [13, 1, 47000, 40279],
      [14, 1, 44000, 37708],
      [15, 2, 0, 0],
    ],
  );
  assert.deepEqual(
    participants.map((p) => [
      p.id,
      p.bestMs,
      p.rankOverall,
      p.rankClass,
      p.rankPax,
      p.classPointsE3,
    ]),
    [
      [1, 48000, 3, 2, 3, 9000],
      [2, 45000, 2, 1, 2, 10000],
      [3, 44000, 1, 1, 1, 10000],
    ],
  );
  assert.deepEqual(stats.ttod, { participantId: 3, ms: 44000 });
  assert.deepEqual(stats.womens, { participantId: 3, ms: 44000 });
  assert.deepEqual(stats.mens, { participantId: 2, ms: 45000 });
});

test('scoreEvent is deterministic and leaves its input alone', () => {
  const input = smallEvent();
  const frozen = JSON.stringify(input);
  assert.deepEqual(scoreEvent(input), scoreEvent(smallEvent()));
  assert.equal(JSON.stringify(input), frozen);
});

test('scoreEvent on a real event gives the same output twice, in the order given', () => {
  const fixture = JSON.parse(
    readFileSync(new URL('../../fixtures/golden/rm-real-01.json', import.meta.url), 'utf8'),
  );
  const a = scoreEvent(fixture);
  const b = scoreEvent(structuredClone(fixture));
  assert.deepEqual(a, b);
  assert.deepEqual(
    a.participants.map((p) => p.id),
    fixture.participants.map((/** @type {any} */ p) => p.id),
  );
});

test('a run whose driver is missing scores 0 and changes no one', () => {
  const input = smallEvent();
  input.runs.push(aRun({ id: 16, participantId: 99, runNumber: 6, rawMs: 40000 }));
  const { participants, runs } = scoreEvent(input);
  assert.deepEqual(runs.at(-1)?.totalMs, 0);
  assert.equal(participants.find((p) => p.rankOverall === 1)?.id, 3);
});

test('diffResults lists only participants and runs whose results moved', () => {
  const before = scoreEvent(smallEvent());
  const input = smallEvent();
  // Driver 1 adds a fast clean run: their results change, and so do the drivers they pass.
  input.runs.push(aRun({ id: 16, participantId: 1, runNumber: 6, rawMs: 43000 }));
  const after = scoreEvent(input);
  const { changedParticipants, changedRuns } = diffResults(before, after);
  assert.deepEqual(
    changedParticipants.map((p) => p.id),
    [1, 2, 3],
  );
  assert.deepEqual(
    changedRuns.map((r) => r.id),
    [16],
  );
  assert.deepEqual(diffResults(after, after), { changedParticipants: [], changedRuns: [] });
});

test('diffResults ignores fields the pipeline does not write', () => {
  const before = scoreEvent(smallEvent());
  const after = {
    participants: before.participants.map((p) => ({ ...p, firstName: 'Renamed' })),
    runs: before.runs,
  };
  assert.deepEqual(diffResults(before, after).changedParticipants, []);
});
