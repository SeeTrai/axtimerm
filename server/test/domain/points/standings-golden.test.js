// SPDX-License-Identifier: GPL-3.0-only
// Season standings checked against the standings rm stored for three full club seasons
// (fixtures/golden/standings, made by scripts/rm-golden-standings.js). Every driver must match
// rm's totals, events, per-event points, place and prior place, or carry one of the known
// differences in KNOWN_DIFFERENCES.md, each of which the test verifies from the fixture's data.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { computeStandings } from '../../../src/domain/points/standings.js';
import { classGroupOf } from '../../../src/domain/scoring/rankings.js';

const dir = new URL('../../fixtures/golden/standings/', import.meta.url);
const knownFile = new URL('known-differences.json', dir);
const known = JSON.parse(readFileSync(knownFile, 'utf8'));
// UPDATE_GOLDEN=1 rewrites known-differences.json; explain every change in KNOWN_DIFFERENCES.md.
const update = process.env.UPDATE_GOLDEN === '1';
/** @type {Record<string, Record<string, Record<string, string[]>>>} */
const updated = {};
const FIXTURES = ['rm-season-01', 'rm-season-02', 'rm-season-03'];

/** @param {number | null} memberId @param {string} classKey */
const keyOf = (memberId, classKey) => `${memberId}|${classKey}`;
/** rm wrote 0 (or nothing) for "no prior place"; the new code uses null. */
const prior = (/** @type {number | null} */ v) => (v == null || v <= 0 ? null : v);

/**
 * Compares one board and sorts each difference into a known category, or 'unexplained'.
 * @param {any} fx
 * @param {'class' | 'pax'} board
 */
function classify(fx, board) {
  // rm passed eventsToQualify along and never used it (rm-findings §2), so its boards rank
  // everyone together; compare with the same, and rm's tie rule.
  const season = {
    ...fx.season,
    eventsToQualify: 0,
    standingsTieRule: /** @type {const} */ ('rm'),
  };
  const standings = computeStandings({ events: fx.events, rows: fx.rows, season });
  const groupOf = (/** @type {any} */ r) => (board === 'class' ? classGroupOf(r) : '');

  /** Entries with two rows in one event, and each entry's points per event from the rows. */
  const duplicates = new Set();
  /** @type {Map<string, Record<string, number>>} */
  const rowPoints = new Map();
  for (const r of fx.rows) {
    if (r.memberId === null || r.isFun) continue;
    const key = keyOf(r.memberId, groupOf(r));
    const points = rowPoints.get(key) ?? {};
    const value = board === 'class' ? r.classPointsE3 : r.paxPointsE3;
    if (r.eventId in points) duplicates.add(key);
    points[r.eventId] = Math.max(points[r.eventId] ?? 0, value);
    rowPoints.set(key, points);
  }
  /** rm's per-event points disagree with the points on the participants: stored before a change. */
  const stale = (/** @type {string} */ key, /** @type {any} */ x) => {
    const points = rowPoints.get(key) ?? {};
    const events = new Set([...Object.keys(points), ...Object.keys(x.perEventE3)]);
    return [...events].some((e) => points[e] !== x.perEventE3[e]);
  };

  const got = new Map(standings[board].map((e) => [keyOf(e.memberId, e.classKey), e]));
  const expected = new Map(
    fx.expected[board]
      .filter((/** @type {any} */ x) => x.memberId !== null)
      .map((/** @type {any} */ x) => [keyOf(x.memberId, x.classKey), x]),
  );
  /** @type {Record<string, string[]>} */
  const found = {};
  const add = (/** @type {string} */ category, /** @type {string} */ key) => {
    found[category] ??= [];
    found[category].push(key);
  };
  const changedGroups = new Set(
    [...duplicates, ...[...expected].filter(([k, x]) => stale(k, x)).map(([k]) => k)].map((k) =>
      k.slice(k.indexOf('|') + 1),
    ),
  );
  for (const [key, x] of expected) {
    const g = got.get(key);
    if (!g) {
      add('unexplained', `${key} missing`);
      continue;
    }
    const same = (/** @type {string} */ f) => JSON.stringify(g[f]) === JSON.stringify(x[f]);
    const totals = ['totalE3', 'totalWithDropsE3', 'eventCount', 'perEventE3'].every(same);
    if (totals && g.rank === x.rank && prior(g.priorRank) === prior(x.priorRank)) continue;
    if (duplicates.has(key)) add('rm-duplicate-entry', key);
    else if (stale(key, x)) add('rm-stale-board', key);
    else if (totals && changedGroups.has(x.classKey)) add('rm-rank-shift', key);
    else add('unexplained', key);
  }
  // Drivers rm's board names by a member id no participant has any more (member merged or
  // relinked after the board was stored): rm's entry has no member here, ours is extra.
  const unlinked = fx.expected[board].filter((/** @type {any} */ x) => x.memberId === null);
  for (const key of got.keys()) if (!expected.has(key)) add('rm-relinked-member', key);
  return { found, unlinked: unlinked.length };
}

for (const name of FIXTURES) {
  const fx = JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8'));
  for (const board of /** @type {const} */ (['class', 'pax'])) {
    test(`${name} ${board} standings match rm, apart from the known differences`, () => {
      const { found, unlinked } = classify(fx, board);
      assert.deepEqual(found.unexplained ?? [], []);
      const { 'rm-relinked-member': relinked = [], ...rest } = found;
      assert.ok(relinked.length <= unlinked, 'one extra entry per rm entry without a member');
      const sorted = Object.fromEntries(
        Object.entries(rest).map(([category, keys]) => [category, [...keys].sort()]),
      );
      if (update) {
        updated[name] ??= {};
        updated[name][board] = sorted;
        writeFileSync(knownFile, `${JSON.stringify(updated, null, 2)}\n`);
      } else assert.deepEqual(sorted, known[name]?.[board] ?? {});
    });
  }
}
