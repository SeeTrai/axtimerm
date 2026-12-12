// SPDX-License-Identifier: AGPL-3.0-only

// Combined results for a two-day pair made from two real events (phase-14 P14.3). The expected
// places were worked out separately from the engine (fixtures/golden/multi-day/README.md).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combineSegments } from '../../../src/domain/scoring/combined.js';

/** @type {any} */
const pair = JSON.parse(
  readFileSync(
    new URL('../../fixtures/golden/multi-day/rm-real-01-02.json', import.meta.url),
    'utf8',
  ),
);

test('rm-real-01 + rm-real-02: combined times and places match the worked-out values', () => {
  const results = combineSegments({
    drivers: pair.drivers,
    segmentCount: 2,
    rules: { missingSegment: 'unranked' },
  });
  const got = results.map((r) => ({
    id: r.id,
    combinedMs: r.combinedMs,
    combinedPaxMs: r.combinedPaxMs,
    rankCombinedOverall: r.rankCombinedOverall,
    rankCombinedPax: r.rankCombinedPax,
    rankCombinedClass: r.rankCombinedClass,
  }));
  assert.deepEqual(got, pair.expected);
});

test('rm-real-01 + rm-real-02: hand-checked podium', () => {
  const results = combineSegments({
    drivers: pair.drivers,
    segmentCount: 2,
    rules: { missingSegment: 'unranked' },
  });
  const podium = results
    .filter((r) => r.rankCombinedOverall > 0 && r.rankCombinedOverall <= 3)
    .sort((a, b) => a.rankCombinedOverall - b.rankCombinedOverall)
    .map((r) => [r.id, r.combinedMs]);
  // 41.194 + 56.111, 44.878 + 60.597, 46.522 + 63.431
  assert.deepEqual(podium, [
    ['d2:p023', 97_305],
    ['d2:p085', 105_475],
    ['d2:p019', 109_953],
  ]);
});
