// SPDX-License-Identifier: AGPL-3.0-only

// Checks the golden scoring fixtures themselves (server/test/fixtures/golden/README.md) until the
// engine that P4A.5 compares them with exists: they are well formed, carry no personal data, and
// rm's stored run totals agree with the planned integer rules except for the listed differences.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const dir = new URL('../fixtures/golden/', import.meta.url);
const names = readdirSync(dir)
  .filter((f) => /^rm-real-\d+\.json$/.test(f))
  .sort();
/** @type {{ fixture: string, run?: string, participant?: string, field: string, rm: number, new: number, reason: string }[]} */
const known = JSON.parse(readFileSync(new URL('known-differences.json', dir), 'utf8'));
const PENALTIES = new Set(['', 'dnf', 'off', 'rerun']);

/** @param {string} name */
function load(name) {
  const text = readFileSync(new URL(name, dir), 'utf8');
  return { text, fixture: JSON.parse(text) };
}

test('there are golden fixtures to check', () => {
  assert.ok(names.length >= 3, `found ${names.length}`);
});

for (const name of names) {
  test(`${name} is well formed`, () => {
    const { fixture } = load(name);
    assert.equal(`${fixture.fixture}.json`, name);
    const ids = new Set(fixture.participants.map((/** @type {any} */ p) => p.id));
    assert.equal(ids.size, fixture.participants.length);
    for (const p of fixture.participants) {
      assert.ok(Number.isInteger(p.paxIndexE4) && p.paxIndexE4 > 0 && p.paxIndexE4 <= 20000, p.id);
    }
    const runIds = new Set();
    for (const r of fixture.runs) {
      runIds.add(r.id);
      assert.ok(ids.has(r.participantId), `${r.id} has no participant`);
      assert.ok(Number.isInteger(r.rawMs) && r.rawMs >= 0, r.id);
      assert.ok(Number.isInteger(r.cones) && r.cones >= 0, r.id);
      assert.ok(PENALTIES.has(r.penalty), r.id);
      assert.ok(r.status === 'F' || r.status === 'Q', r.id);
    }
    assert.equal(runIds.size, fixture.runs.length);
    assert.deepEqual(
      fixture.expected.runs.map((/** @type {any} */ r) => r.id),
      fixture.runs.map((/** @type {any} */ r) => r.id),
    );
    assert.deepEqual(
      fixture.expected.participants.map((/** @type {any} */ p) => p.id),
      [...ids],
    );
    for (const stat of Object.values(fixture.expected.stats ?? {})) {
      assert.ok(stat.participantId === null || ids.has(stat.participantId));
    }
  });

  test(`${name} carries no personal data`, () => {
    const { text, fixture } = load(name);
    assert.ok(!text.includes('@'));
    fixture.participants.forEach((/** @type {any} */ p, /** @type {number} */ i) => {
      assert.equal(p.firstName, 'Driver');
      assert.equal(p.lastName, String(i + 1).padStart(3, '0'));
      assert.equal(p.carNumber, String(i + 1));
      assert.equal(p.carDesc, '');
      assert.match(p.className, /^[A-Z0-9_-]+$/);
    });
  });

  test(`${name}: rm's run totals follow the integer rules except known differences`, () => {
    const { fixture } = load(name);
    const index = new Map(fixture.participants.map((/** @type {any} */ p) => [p.id, p.paxIndexE4]));
    const expected = new Map(fixture.expected.runs.map((/** @type {any} */ r) => [r.id, r]));
    const found = [];
    for (const run of fixture.runs) {
      // A run without a time scores 0 whatever its cones (phase 4A, scoreRun).
      const totalMs = run.rawMs > 0 ? run.rawMs + run.cones * fixture.eventRules.conePenaltyMs : 0;
      const paxMs = Math.floor((totalMs * index.get(run.participantId)) / 10000);
      const rm = expected.get(run.id);
      if (rm.totalMs !== totalMs)
        found.push({ run: run.id, field: 'totalMs', rm: rm.totalMs, new: totalMs });
      if (rm.paxMs !== paxMs) found.push({ run: run.id, field: 'paxMs', rm: rm.paxMs, new: paxMs });
    }
    // Both ways: a new difference fails, and so does a listed one that no longer happens.
    const listed = known
      .filter((k) => k.fixture === fixture.fixture && k.run)
      .map(({ run, field, rm, new: next }) => ({ run, field, rm, new: next }));
    assert.deepEqual(found, listed);
  });
}
