// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { formatCsv } from '../../../src/domain/csv.js';
import {
  allRunsCsvRows,
  boardOrder,
  resultsCsvRows,
  seconds,
} from '../../../src/domain/exports/results.js';
import { entries, memberNumbers, runs } from './fixture.js';

const FIXTURES = new URL('../../fixtures/exports/', import.meta.url);

/**
 * Compare with a golden CSV file. `UPDATE_GOLDEN=1` rewrites it (then check the diff by hand).
 * @param {string} name
 * @param {string} actual
 */
function golden(name, actual) {
  const file = new URL(name, FIXTURES);
  if (process.env.UPDATE_GOLDEN) writeFileSync(file, actual);
  assert.equal(actual, readFileSync(file, 'utf8'));
}

test('seconds writes three decimals, never minutes', () => {
  assert.equal(seconds(45_123), '45.123');
  assert.equal(seconds(61_000), '61.000');
  assert.equal(seconds(5), '0.005');
});

test('boardOrder: placed by place, then the rest by car; class board by class group', () => {
  const ids = (/** @type {any[]} */ list) => list.map((p) => p.id);
  assert.deepEqual(ids(boardOrder(entries, 'overall')), [33, 11, 44, 22, 55]);
  assert.deepEqual(ids(boardOrder(entries, 'pax')), [33, 11, 22, 44, 55]);
  assert.deepEqual(ids(boardOrder(entries, 'class')), [44, 11, 22, 55, 33]);
});

test('results CSV, combined penalty column (golden)', () => {
  golden(
    'results-overall-combined.csv',
    formatCsv(
      resultsCsvRows({ entries, runs, memberNumbers, board: 'overall', penaltyColumn: 'combined' }),
    ),
  );
});

test('results CSV, separate penalty column (golden)', () => {
  golden(
    'results-class-separate.csv',
    formatCsv(
      resultsCsvRows({ entries, runs, memberNumbers, board: 'class', penaltyColumn: 'separate' }),
    ),
  );
});

test('results CSV: the placeholder that never ran is left out, queued runs are not runs', () => {
  const rows = resultsCsvRows({
    entries,
    runs,
    memberNumbers,
    board: 'overall',
    penaltyColumn: 'combined',
  });
  assert.equal(rows.length, 5, 'header + four drivers');
  assert.ok(!rows.some((r) => r[0] === 'UNKNOWN'));
  const avery = rows.find((r) => r[0] === 'Avery');
  assert.deepEqual(avery?.slice(12), ['46.500 +1', '46.000']);
});

test('all runs CSV (golden)', () => {
  golden('all-runs.csv', formatCsv(allRunsCsvRows({ entries, runs })));
});
