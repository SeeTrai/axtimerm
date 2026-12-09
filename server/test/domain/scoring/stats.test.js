// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scoreEvent } from '../../../src/domain/scoring/event.js';
import { eventStats } from '../../../src/domain/scoring/stats.js';

/**
 * @param {string} id
 * @param {Partial<import('../../../src/domain/scoring/stats.js').StatsInput>} more
 */
const driver = (id, more = {}) => ({
  id,
  isLadies: false,
  isFun: false,
  bestMs: 0,
  bestPaxMs: 0,
  rankOverall: 0,
  rankPax: 0,
  totalCones: 0,
  totalDnfs: 0,
  totalReruns: 0,
  ...more,
});

test('TTOD categories follow the overall places', () => {
  const stats = eventStats([
    driver('m2', { bestMs: 46000, rankOverall: 3, rankPax: 2, bestPaxMs: 39000 }),
    driver('f1', { bestMs: 44000, rankOverall: 1, isFun: true, bestPaxMs: 37000 }),
    driver('w1', { bestMs: 45000, rankOverall: 2, isLadies: true, rankPax: 1, bestPaxMs: 38000 }),
    driver('n1'),
  ]);
  assert.deepEqual(stats.ttod, { participantId: 'f1', ms: 44000 });
  // Men's is the fastest driver not marked ladies, FUN included, as in rm.
  assert.deepEqual(stats.mens, { participantId: 'f1', ms: 44000 });
  assert.deepEqual(stats.womens, { participantId: 'w1', ms: 45000 });
  assert.deepEqual(stats.fun, { participantId: 'f1', ms: 44000 });
  assert.deepEqual(stats.pax, { participantId: 'w1', ms: 38000 });
});

test('counts go to the first driver with the most, in overall order; nobody means no driver', () => {
  const stats = eventStats([
    driver('slow', { bestMs: 50000, rankOverall: 2, totalCones: 4, totalDnfs: 2 }),
    driver('fast', { bestMs: 45000, rankOverall: 1, totalCones: 4, totalDnfs: 1 }),
    driver('none', { totalCones: 3, totalDnfs: 2 }),
  ]);
  assert.deepEqual(stats.coneKiller, { participantId: 'fast', count: 4 });
  assert.deepEqual(stats.mostDnfs, { participantId: 'slow', count: 2 });
  assert.deepEqual(stats.mostReruns, { participantId: null, count: 0 });
});

test('an event without times has an empty TTOD block', () => {
  const stats = eventStats([driver('a'), driver('b')]);
  for (const key of ['ttod', 'pax', 'mens', 'womens', 'fun']) {
    assert.deepEqual(/** @type {any} */ (stats)[key], { participantId: null, ms: 0 }, key);
  }
});

// The TTOD block against rm's stored one for each golden fixture. rm's rerun counter is not
// compared: its stored totals don't match the runs (KNOWN_DIFFERENCES.md, totalReruns).
const dir = new URL('../../fixtures/golden/', import.meta.url);
for (const name of readdirSync(dir).filter((f) => /^rm-real-\d+\.json$/.test(f))) {
  test(`${name}: TTOD block matches rm`, () => {
    /** @type {any} */
    const fixture = JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
    const { stats } = scoreEvent(fixture);
    const { reruns, dnfs, ...rest } = fixture.expected.stats;
    const { mostReruns, mostDnfs, ...ours } = stats;
    assert.deepEqual(ours, rest);
    assert.deepEqual(mostDnfs, dnfs);
  });
}
