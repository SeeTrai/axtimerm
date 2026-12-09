// SPDX-License-Identifier: AGPL-3.0-only

// summarizeParticipant against the totals rm stored for real events (golden fixtures). Every
// difference must be listed in known-differences.json and explained in KNOWN_DIFFERENCES.md.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { summarizeParticipant } from '../../../src/domain/scoring/participant.js';

const dir = new URL('../../fixtures/golden/', import.meta.url);
const names = readdirSync(dir)
  .filter((f) => /^rm-real-\d+\.json$/.test(f))
  .sort();
/** @type {{ fixture: string, participant?: string, field: string, rm: number, new: number, stage?: string }[]} */
const known = JSON.parse(readFileSync(new URL('known-differences.json', dir), 'utf8'));

// Our field → rm's stored field. `totalReruns` is left out (KNOWN_DIFFERENCES.md).
const FIELDS = /** @type {const} */ ({
  totalRuns: 'totalRuns',
  countedRuns: 'totalCountedRuns',
  totalCones: 'totalCones',
  totalDnfs: 'totalDnfs',
  bestMs: 'bestMs',
  bestPaxMs: 'bestPaxMs',
});

for (const name of names) {
  test(`${name}: participant totals match rm except known differences`, () => {
    /** @type {any} */
    const fixture = JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
    const stored = new Map(fixture.expected.participants.map((/** @type {any} */ p) => [p.id, p]));
    /** @type {Map<string, any[]>} */
    const runsOf = new Map();
    for (const run of fixture.runs) {
      runsOf.set(run.participantId, [...(runsOf.get(run.participantId) ?? []), run]);
    }
    const found = [];
    for (const p of fixture.participants) {
      const summary = summarizeParticipant(p, runsOf.get(p.id) ?? [], fixture.eventRules);
      for (const [field, rmField] of Object.entries(FIELDS)) {
        const rm = stored.get(p.id)[rmField];
        const next = summary[/** @type {keyof typeof FIELDS} */ (field)];
        if (rm !== next) found.push({ participant: p.id, field, rm, new: next });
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
