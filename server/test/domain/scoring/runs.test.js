// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countedRuns, driverRunNumbers } from '../../../src/domain/scoring/runs.js';
import { aRun } from '../../builders.js';

/** @param {readonly import("../../../src/domain/scoring/types.js").RunInput[]} runs */
const ids = (runs) => runs.map((r) => r.id);

/**
 * Runs from short codes, in run order: C clean, D dnf, O off, R rerun, Z clean with no time,
 * Q queued.
 * @param {string} codes
 */
function runsOf(codes) {
  return [...codes].map((code, i) =>
    aRun({
      id: i + 1,
      runNumber: (i + 1) * 10,
      status: code === 'Q' ? 'Q' : 'F',
      rawMs: code === 'Z' || code === 'Q' ? 0 : 45000 + i,
      penalty: /** @type {const} */ ({ D: 'dnf', O: 'off', R: 'rerun' })[code] ?? '',
    }),
  );
}

test('countedRuns: penalties, missing times and the max-runs limit', () => {
  const cases = [
    { name: 'all clean, no limit', codes: 'CCC', maxRuns: 0, counted: [1, 2, 3] },
    { name: 'DNF and off never count', codes: 'CDOC', maxRuns: 0, counted: [1, 4] },
    { name: 'a run without a time never counts', codes: 'CZC', maxRuns: 0, counted: [1, 3] },
    { name: 'queued runs never count', codes: 'CQ', maxRuns: 0, counted: [1] },
    { name: 'max 1', codes: 'CCC', maxRuns: 1, counted: [1] },
    { name: 'the run exactly at the limit counts', codes: 'CCC', maxRuns: 3, counted: [1, 2, 3] },
    { name: 'the run after the limit does not', codes: 'CCCC', maxRuns: 3, counted: [1, 2, 3] },
    { name: 'DNFs use up runs', codes: 'DDCC', maxRuns: 3, counted: [3] },
    { name: 'off course uses up a run', codes: 'OCCC', maxRuns: 3, counted: [2, 3] },
    { name: 'a run without a time uses up a run', codes: 'ZCCC', maxRuns: 3, counted: [2, 3] },
    { name: 'a rerun before the limit uses none', codes: 'CRCC', maxRuns: 3, counted: [1, 3, 4] },
    { name: 'a rerun of the last allowed run', codes: 'CCRC', maxRuns: 3, counted: [1, 2, 4] },
    {
      name: 'a rerun after the limit changes nothing',
      codes: 'CCCRC',
      maxRuns: 3,
      counted: [1, 2, 3],
    },
    { name: 'queued runs use none', codes: 'CQC', maxRuns: 2, counted: [1, 3] },
    { name: 'no runs', codes: '', maxRuns: 3, counted: [] },
  ];
  for (const { name, codes, maxRuns, counted } of cases) {
    assert.deepEqual(ids(countedRuns(runsOf(codes), { maxRuns })), counted, name);
  }
});

test('countedRuns walks in run order, not input order, and leaves the input alone', () => {
  const runs = runsOf('CCD');
  const shuffled = Object.freeze([runs[2], runs[0], runs[1]]);
  assert.deepEqual(ids(countedRuns(shuffled, { maxRuns: 2 })), [1, 2]);
  assert.deepEqual(ids(shuffled), [3, 1, 2]);
});

test('driverRunNumbers: reruns share the number of the run that replaces them', () => {
  const cases = [
    { codes: 'CCC', numbers: [1, 2, 3] },
    { codes: 'CRC', numbers: [1, 2, 2] },
    { codes: 'RRC', numbers: [1, 1, 1] },
    { codes: 'CDOC', numbers: [1, 2, 3, 4] },
    { codes: 'CCQ', numbers: [1, 2, 3] },
    { codes: 'CRCRQ', numbers: [1, 2, 2, 3, 3] },
  ];
  for (const { codes, numbers } of cases) {
    const map = driverRunNumbers(runsOf(codes));
    assert.deepEqual(
      runsOf(codes).map((r) => map.get(r.id)),
      numbers,
      codes,
    );
  }
});

test('driverRunNumbers numbers by run order whatever order the runs come in', () => {
  const runs = runsOf('CRC');
  const map = driverRunNumbers([runs[2], runs[1], runs[0]]);
  assert.deepEqual([map.get(1), map.get(2), map.get(3)], [1, 2, 2]);
  assert.equal(driverRunNumbers([]).size, 0);
});
