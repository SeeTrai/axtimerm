// SPDX-License-Identifier: AGPL-3.0-only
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

  /** Each entry's rows: best points per event (ours), the sum and every value (what rm used). */
  /**
   * @type {Map<string, { best: Record<string, number>, sum: Record<string, number>,
   *   values: Record<string, number[]>, rows: number }>}
   */
  const rowPoints = new Map();
  for (const r of fx.rows) {
    if (r.memberId === null || r.isFun) continue;
    const key = keyOf(r.memberId, groupOf(r));
    const p = rowPoints.get(key) ?? { best: {}, sum: {}, values: {}, rows: 0 };
    const value = board === 'class' ? r.classPointsE3 : r.paxPointsE3;
    p.best[r.eventId] = Math.max(p.best[r.eventId] ?? 0, value);
    p.sum[r.eventId] = (p.sum[r.eventId] ?? 0) + value;
    p.values[r.eventId] = [...(p.values[r.eventId] ?? []), value];
    p.rows += 1;
    rowPoints.set(key, p);
  }
  /** @param {Record<string, number>} a @param {Record<string, number>} b */
  const sameMap = (a, b) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].every((e) => a[e] === b[e]);
  /** @param {Record<string, number>} m */
  const sumOf = (m) => Object.values(m).reduce((t, v) => t + v, 0);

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
  const same = (/** @type {any} */ g, /** @type {any} */ x, /** @type {string} */ f) =>
    JSON.stringify(g[f]) === JSON.stringify(x[f]);

  // Totals: each difference must be exactly what its cause predicts.
  /** Keys whose totals rm stored differently for a known reason: ranked below with rm's numbers. */
  const known = new Set();
  for (const [key, x] of expected) {
    const g = got.get(key);
    if (!g) {
      add('unexplained', `${key} missing`);
      continue;
    }
    const totals = ['totalE3', 'totalWithDropsE3', 'eventCount', 'perEventE3'].every((f) =>
      same(g, x, f),
    );
    if (totals) continue;
    const p = rowPoints.get(key) ?? { best: {}, sum: {}, values: {}, rows: 0 };
    const extraEvents = p.rows - Object.keys(p.best).length;
    if (
      extraEvents > 0 &&
      x.eventCount === g.eventCount + extraEvents &&
      x.totalE3 === sumOf(p.sum) &&
      Object.entries(x.perEventE3).every(([e, v]) => (p.values[e] ?? []).includes(v))
    ) {
      // Two cars in one event: rm added both rows' points to the total, counted the event
      // twice, and showed one of the rows for that event.
      add('rm-duplicate-entry', key);
      known.add(key);
    } else if (sumOf(x.perEventE3) === x.totalE3 && !sameMap(x.perEventE3, p.best)) {
      // rm's own per-event points add up to its total but aren't the participants' points:
      // stored before a change.
      add('rm-stale-board', key);
      known.add(key);
    } else add('unexplained', `${key} totals`);
  }

  // Drivers rm's board names by a member id no participant has any more (member merged or
  // relinked after the board was stored): each extra entry of ours must have an rm entry
  // without a member in the same group with the same total, one to one.
  const unlinked = fx.expected[board].filter((/** @type {any} */ x) => x.memberId === null);
  const unused = [...unlinked];
  for (const [key, g] of got) {
    if (expected.has(key)) continue;
    const i = unused.findIndex(
      (x) => x.classKey === g.classKey && x.totalWithDropsE3 === g.totalWithDropsE3,
    );
    if (i >= 0) {
      unused.splice(i, 1);
      add('rm-relinked-member', key);
    } else add('unexplained', `${key} extra`);
  }
  // Places: rank every group again by our rule, with rm's totals for the known entries. That
  // must give rm's place for every driver, so a place only differs because of a known entry.
  /** @type {Map<string, { key: string, total: number, events: number }[]>} */
  const groups = new Map();
  for (const [key, g] of got) {
    const x = expected.get(key);
    const useRm = known.has(key) && x;
    const entry = {
      key,
      total: useRm ? x.totalWithDropsE3 : g.totalWithDropsE3,
      events: useRm ? x.eventCount : g.eventCount,
    };
    const list = groups.get(g.classKey) ?? [];
    list.push(entry);
    groups.set(g.classKey, list);
  }
  // rm's entries without a member that no entry of ours stands for (a member merged into
  // another one of ours) still took a place on rm's board.
  for (const x of unused) {
    const list = groups.get(x.classKey) ?? [];
    list.push({
      key: `rm-unlinked|${x.classKey}`,
      total: x.totalWithDropsE3,
      events: x.eventCount,
    });
    groups.set(x.classKey, list);
  }
  for (const list of groups.values()) {
    // Dense places by total; rm's class rule lists fewer events first but shares the place.
    const totals = [...new Set(list.map((e) => e.total))].sort((a, b) => b - a);
    for (const e of list) {
      const x = expected.get(e.key);
      const g = got.get(e.key);
      if (!x || !g) continue;
      const place = totals.indexOf(e.total) + 1;
      if (place !== x.rank) add('unexplained', `${e.key} place ${place} rm ${x.rank}`);
      else if (g.rank !== x.rank && !known.has(e.key)) add('rm-rank-shift', e.key);
      else if (prior(g.priorRank) !== prior(x.priorRank) && !known.has(e.key)) {
        // rm's prior place came from its own board after the event before; only allowed where
        // a known entry sits in the same group (rm's earlier totals for it aren't stored).
        if (list.some((o) => known.has(o.key))) add('rm-rank-shift', e.key);
        else add('unexplained', `${e.key} prior`);
      }
    }
  }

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
