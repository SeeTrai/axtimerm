// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeParticipant } from '../../../src/domain/scoring/participant.js';
import { aRun } from '../../builders.js';

const driver = { paxIndexE4: 8570 };
const rules = { conePenaltyMs: 2000, maxRuns: 0 };

/**
 * Runs in order from [raw ms, cones, penalty, status] tuples.
 * @param {[number, number?, ('' | 'dnf' | 'off' | 'rerun')?, ('Q' | 'F')?][]} rows
 */
const runs = (rows) =>
  rows.map(([rawMs, cones = 0, penalty = '', status = 'F'], i) =>
    aRun({ id: i + 1, runNumber: i + 1, rawMs, cones, penalty, status }),
  );

test('clean runs: best total and PAX, and the totals', () => {
  const summary = summarizeParticipant(driver, runs([[46000], [45000, 1], [44500]]), rules);
  assert.deepEqual(summary, {
    totalRuns: 3,
    countedRuns: 3,
    totalCones: 1,
    totalDnfs: 0,
    totalReruns: 0,
    bestMs: 44500,
    bestPaxMs: 38136, // 44500 × 0.857 = 38136.5, truncated
    timesMs: [44500, 46000, 47000],
    paxTimesMs: [38136, 39422, 40279],
  });
});

test('cones can make a faster raw time lose', () => {
  // 44.000 + 2 cones = 48.000 is slower than a clean 46.000.
  const summary = summarizeParticipant(driver, runs([[44000, 2], [46000]]), rules);
  assert.equal(summary.bestMs, 46000);
  assert.equal(summary.bestPaxMs, 39422);
});

test('a driver with only DNFs and off-course runs has no time', () => {
  const summary = summarizeParticipant(
    driver,
    runs([
      [44000, 1, 'dnf'],
      [45000, 0, 'off'],
      [0, 0, 'dnf'],
    ]),
    rules,
  );
  assert.deepEqual(summary, {
    totalRuns: 3,
    countedRuns: 3,
    totalCones: 1,
    totalDnfs: 2,
    totalReruns: 0,
    bestMs: 0,
    bestPaxMs: 0,
    timesMs: [],
    paxTimesMs: [],
  });
});

test('the run that replaces a rerun can be the best, and the rerun itself never is', () => {
  const summary = summarizeParticipant(driver, runs([[46000], [43000, 0, 'rerun'], [44000]]), {
    conePenaltyMs: 2000,
    maxRuns: 2,
  });
  assert.equal(summary.bestMs, 44000);
  assert.equal(summary.totalRuns, 3);
  assert.equal(summary.countedRuns, 2);
  assert.equal(summary.totalReruns, 1);
});

test('max runs: DNFs use up runs, so a later fast run does not count', () => {
  const summary = summarizeParticipant(
    driver,
    runs([[47000, 0, 'dnf'], [46000], [45000, 0, 'off'], [40000]]),
    { conePenaltyMs: 2000, maxRuns: 3 },
  );
  assert.equal(summary.bestMs, 46000);
  assert.equal(summary.countedRuns, 4);
  assert.equal(summary.totalDnfs, 1);
});

test('queued runs are left out of every total', () => {
  const summary = summarizeParticipant(
    driver,
    runs([
      [45000, 1],
      [0, 0, '', 'Q'],
    ]),
    rules,
  );
  assert.equal(summary.totalRuns, 1);
  assert.equal(summary.countedRuns, 1);
  assert.equal(summary.totalCones, 1);
});

test('cones count on every finished run, penalties and reruns included', () => {
  const summary = summarizeParticipant(
    driver,
    runs([
      [45000, 1],
      [44000, 2, 'dnf'],
      [43000, 3, 'rerun'],
      [46000, 1, 'off'],
    ]),
    rules,
  );
  assert.equal(summary.totalCones, 7);
});

test('no runs, and the inputs are left alone', () => {
  assert.deepEqual(summarizeParticipant(driver, [], rules), {
    totalRuns: 0,
    countedRuns: 0,
    totalCones: 0,
    totalDnfs: 0,
    totalReruns: 0,
    bestMs: 0,
    bestPaxMs: 0,
    timesMs: [],
    paxTimesMs: [],
  });
  const list = Object.freeze(runs([[45000], [44000]]).map((r) => Object.freeze(r)));
  summarizeParticipant(Object.freeze({ ...driver }), list, Object.freeze({ ...rules }));
});

test('the cone penalty and PAX index come from the event and the driver', () => {
  const summary = summarizeParticipant({ paxIndexE4: 10000 }, runs([[45000, 2]]), {
    conePenaltyMs: 1000,
    maxRuns: 0,
  });
  assert.equal(summary.bestMs, 47000);
  assert.equal(summary.bestPaxMs, 47000);
});

test('a run whose PAX time truncates to 0 stays the best PAX time', () => {
  // 1 ms × 0.857 = 0.857 ms → 0; a slower run must not replace it.
  const summary = summarizeParticipant(driver, runs([[1], [45000]]), rules);
  assert.equal(summary.bestMs, 1);
  assert.equal(summary.bestPaxMs, 0);
});
