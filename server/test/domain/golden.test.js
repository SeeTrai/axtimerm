// SPDX-License-Identifier: AGPL-3.0-only

// The golden suite (phase-04a P4A.5): scoreEvent, end to end, against the results rm stored for
// real events (server/test/fixtures/golden/). Every difference from rm is listed in
// known-differences.json and explained in KNOWN_DIFFERENCES.md, so a new one fails, and so does a
// listed one that no longer happens. The scoring/*-golden tests check each stage on its own.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { scoreEvent } from '../../src/domain/scoring/event.js';

const dir = new URL('../fixtures/golden/', import.meta.url);
const names = readdirSync(dir)
  .filter((f) => /^rm-real-\d+\.json$/.test(f))
  .sort();
/** @type {{ fixture: string, run?: string, participant?: string, field: string, rm: number, new: number, stage?: string }[]} */
const known = JSON.parse(readFileSync(new URL('known-differences.json', dir), 'utf8'));

// Our participant field → rm's stored field. Points are × 1000 here. Not compared: totalReruns
// (rm's counter is inflated) and driverRunNumber on runs (rm let it go stale); KNOWN_DIFFERENCES.md.
const PARTICIPANT_FIELDS = /** @type {const} */ ({
  bestMs: 'bestMs',
  bestPaxMs: 'bestPaxMs',
  totalRuns: 'totalRuns',
  countedRuns: 'totalCountedRuns',
  totalCones: 'totalCones',
  totalDnfs: 'totalDnfs',
  rankOverall: 'rankOverall',
  diffOverallMs: 'diffOverallMs',
  diffPrevOverallMs: 'diffPrevOverallMs',
  rankPax: 'rankPax',
  diffPaxMs: 'diffPaxMs',
  diffPrevPaxMs: 'diffPrevPaxMs',
  paxPointsE3: 'paxPoints',
  rankClass: 'rankClass',
  diffClassMs: 'diffClassMs',
  diffPrevClassMs: 'diffPrevClassMs',
  classPointsE3: 'classPoints',
});

for (const name of names) {
  test(`${name}: scoreEvent reproduces rm's results except known differences`, () => {
    /** @type {any} */
    const fixture = JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
    const result = scoreEvent(fixture);
    const listed = known.filter((k) => k.fixture === fixture.fixture);
    /** @param {readonly { id: unknown }[]} rows */
    const ids = (rows) => rows.map((r) => String(r.id)).sort();

    // Every stored run and driver comes back exactly once, so none can be dropped or doubled.
    assert.deepEqual(ids(result.runs), ids(fixture.expected.runs));
    assert.deepEqual(ids(result.participants), ids(fixture.expected.participants));

    // Runs: total and PAX time.
    const storedRuns = new Map(fixture.expected.runs.map((/** @type {any} */ r) => [r.id, r]));
    const runDiffs = [];
    for (const run of result.runs) {
      for (const field of /** @type {const} */ (['totalMs', 'paxMs'])) {
        const rm = storedRuns.get(run.id)[field];
        if (rm !== run[field]) runDiffs.push({ run: run.id, field, rm, new: run[field] });
      }
    }
    assert.deepEqual(
      runDiffs,
      listed
        .filter((k) => k.run)
        .map(({ run, field, rm, new: next }) => ({ run, field, rm, new: next })),
    );

    // Participants: totals, places, gaps and points.
    const stored = new Map(fixture.expected.participants.map((/** @type {any} */ p) => [p.id, p]));
    const diffs = [];
    for (const p of result.participants) {
      for (const [field, rmField] of Object.entries(PARTICIPANT_FIELDS)) {
        const value = stored.get(p.id)[rmField];
        const rm = field.endsWith('E3') ? value * 1000 : value;
        const next = /** @type {any} */ (p)[field];
        // rm-diff-float-floor: rm floored float-second gaps, so they are often 1 ms low.
        if (rm === next || (field.startsWith('diff') && rm === next - 1)) continue;
        diffs.push({ participant: p.id, field, rm, new: next });
      }
    }
    const byDriverField = (
      /** @type {{ participant?: string, field: string }} */ a,
      /** @type {{ participant?: string, field: string }} */ b,
    ) =>
      String(a.participant).localeCompare(String(b.participant)) || a.field.localeCompare(b.field);
    assert.deepEqual(
      diffs.sort(byDriverField),
      listed
        .filter((k) => k.participant)
        .map(({ participant, field, rm, new: next }) => ({ participant, field, rm, new: next }))
        .sort(byDriverField),
    );

    // The TTOD block (most reruns left out, as totalReruns).
    const { reruns, dnfs, ...stats } = fixture.expected.stats;
    const { mostReruns, mostDnfs, ...ours } = result.stats;
    assert.deepEqual({ ...ours, mostDnfs }, { ...stats, mostDnfs: dnfs });
  });
}
