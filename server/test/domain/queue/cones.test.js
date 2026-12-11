// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setCones } from '../../../src/domain/queue/cones.js';
import { aQueueDriver, aQueueRun } from '../../builders.js';

/** @typedef {import('../../../src/domain/queue/state.js').ConeHit} ConeHit */

/** @param {ConeHit[]} coneHits */
const event = (coneHits = []) => ({
  participants: [aQueueDriver(1), aQueueDriver(2)],
  runs: [
    aQueueRun(11, 1, 1, { coneHits, cones: coneHits.reduce((s, h) => s + h.cones, 0) }),
    aQueueRun(12, 2, 2, { status: 'Q' }),
  ],
});

/** @param {any} r */
function run11(r) {
  assert.equal(r.ok, true, JSON.stringify(r));
  const run = r.state.runs.find((/** @type {any} */ x) => x.id === 11);
  return { hits: run.coneHits, cones: run.cones, penalty: run.penalty };
}

test('advanced: each station sets its own count, 0 removes the station', () => {
  let state = event();
  state = /** @type {any} */ (setCones(state, { runId: 11, station: 5, cones: 2 })).state;
  state = /** @type {any} */ (setCones(state, { runId: 11, station: 3, cones: 1 })).state;
  assert.deepEqual(run11({ ok: true, state }), {
    hits: [
      { station: 3, cones: 1 },
      { station: 5, cones: 2 },
    ],
    cones: 3,
    penalty: '',
  });
  // A second call from station 5 replaces its count rather than adding to it.
  assert.equal(run11(setCones(state, { runId: 11, station: 5, cones: 1 })).cones, 2);
  assert.deepEqual(run11(setCones(state, { runId: 11, station: 5, cones: 0 })).hits, [
    { station: 3, cones: 1 },
  ]);
});

test('advanced: the station can set a penalty, and leaving it out keeps the old one', () => {
  const dnf = event();
  dnf.runs[0].penalty = 'dnf';
  assert.equal(run11(setCones(dnf, { runId: 11, station: 2, cones: 1 })).penalty, 'dnf');
  assert.equal(run11(setCones(dnf, { runId: 11, station: 2, cones: 0, penalty: '' })).penalty, '');
  assert.equal(
    run11(setCones(event(), { runId: 11, station: 2, cones: 0, penalty: 'off' })).penalty,
    'off',
  );
});

test('a penalty on its own changes only the penalty, never the cones', () => {
  const hits = [
    { station: 0, cones: 1 },
    { station: 4, cones: 2 },
  ];
  assert.deepEqual(run11(setCones(event(hits), { runId: 11, penalty: 'dnf' })), {
    hits,
    cones: 3,
    penalty: 'dnf',
  });
  const dnf = event(hits);
  dnf.runs[0].penalty = 'dnf';
  assert.equal(run11(setCones(dnf, { runId: 11, penalty: '' })).penalty, '');
  const r = /** @type {any} */ (
    setCones(event(), /** @type {any} */ ({ runId: 11, penalty: 'x' }))
  );
  assert.equal(r.code, 'validation');
});

test('basic: +1 adds to station 0, −1 never goes below 0', () => {
  assert.deepEqual(run11(setCones(event(), { runId: 11, delta: 1 })), {
    hits: [{ station: 0, cones: 1 }],
    cones: 1,
    penalty: '',
  });
  assert.deepEqual(run11(setCones(event(), { runId: 11, delta: -1 })).cones, 0);
});

test('basic: −1 comes off station 0 first, then the highest station', () => {
  const mixed = event([
    { station: 0, cones: 1 },
    { station: 2, cones: 1 },
    { station: 4, cones: 1 },
  ]);
  assert.deepEqual(run11(setCones(mixed, { runId: 11, delta: -2 })).hits, [
    { station: 2, cones: 1 },
  ]);
});

test('cones can be called on a queued car before its time arrives', () => {
  const r = /** @type {any} */ (setCones(event(), { runId: 12, delta: 1 }));
  assert.equal(r.state.runs.find((/** @type {any} */ x) => x.id === 12).cones, 1);
});

test('setCones refuses bad values and missing runs', () => {
  const bad = [
    { delta: 0 },
    { delta: 0.5 },
    { station: -1, cones: 1 },
    { station: 1, cones: -1 },
    { station: 1, cones: 1, penalty: 'x' },
  ];
  for (const args of bad) {
    const r = /** @type {any} */ (setCones(event(), /** @type {any} */ ({ runId: 11, ...args })));
    assert.equal(r.code, 'validation', JSON.stringify(args));
  }
  assert.equal(/** @type {any} */ (setCones(event(), { runId: 99, delta: 1 })).code, 'not_found');
});

test('setCones does not change its input', () => {
  const state = event([{ station: 0, cones: 2 }]);
  const copy = structuredClone(state);
  setCones(state, { runId: 11, delta: -1 });
  setCones(state, { runId: 11, station: 0, cones: 0 });
  assert.deepEqual(state, copy);
});
