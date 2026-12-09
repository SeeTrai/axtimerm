// SPDX-License-Identifier: AGPL-3.0-only

// Rankings and points against what rm stored for real events (golden fixtures). The rankings are
// fed rm's own stored best times, so this checks ranking alone; best times are checked in
// participant-golden.test.js. Every difference is listed in known-differences.json and explained
// in KNOWN_DIFFERENCES.md.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { summarizeParticipant } from '../../../src/domain/scoring/participant.js';
import { rankClass, rankOverall, rankPax } from '../../../src/domain/scoring/rankings.js';

const dir = new URL('../../fixtures/golden/', import.meta.url);
const names = readdirSync(dir)
  .filter((f) => /^rm-real-\d+\.json$/.test(f))
  .sort();
/** @type {{ fixture: string, participant?: string, field: string, rm: number, new: number, stage?: string }[]} */
const known = JSON.parse(readFileSync(new URL('known-differences.json', dir), 'utf8'));

// Our field → rm's stored field. Points are stored × 1000 here.
const FIELDS = /** @type {const} */ ({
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
  test(`${name}: rankings and points match rm except known differences`, () => {
    /** @type {any} */
    const fixture = JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
    const stored = new Map(fixture.expected.participants.map((/** @type {any} */ p) => [p.id, p]));
    const drivers = fixture.participants.map((/** @type {any} */ p) => {
      const runs = fixture.runs.filter((/** @type {any} */ r) => r.participantId === p.id);
      const summary = summarizeParticipant(p, runs, fixture.eventRules);
      const rm = stored.get(p.id);
      // Where rm's stored best differs (stale results, KNOWN_DIFFERENCES.md), rank on rm's.
      if (summary.bestMs !== rm.bestMs) summary.timesMs = rm.bestMs ? [rm.bestMs] : [];
      if (summary.bestPaxMs !== rm.bestPaxMs)
        summary.paxTimesMs = rm.bestPaxMs ? [rm.bestPaxMs] : [];
      return { ...p, ...summary, bestMs: rm.bestMs, bestPaxMs: rm.bestPaxMs };
    });
    const ranked = rankClass(
      rankPax(rankOverall(drivers), fixture.seasonRules),
      fixture.seasonRules,
    );
    const found = [];
    for (const p of ranked) {
      for (const [field, rmField] of Object.entries(FIELDS)) {
        const rm = field.endsWith('E3')
          ? stored.get(p.id)[rmField] * 1000
          : stored.get(p.id)[rmField];
        const next = /** @type {any} */ (p)[field];
        // rm-diff-float-floor: rm floored float-second gaps, so they are often 1 ms low.
        if (rm === next || (field.startsWith('diff') && rm === next - 1)) continue;
        found.push({ participant: p.id, field, rm, new: next });
      }
    }
    const listed = known
      .filter(
        (k) => k.fixture === fixture.fixture && k.participant && !k.stage && k.field in FIELDS,
      )
      .map(({ participant, field, rm, new: next }) => ({ participant, field, rm, new: next }));
    assert.deepEqual(found, listed);
  });
}
