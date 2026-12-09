// SPDX-License-Identifier: AGPL-3.0-only
// rescoreDrivers must always give what a full scoreEvent gives (rm-findings.md §2: rm's
// incremental updates and its full recalculation disagreed). Random events, random changes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rescoreDrivers, scoreEvent } from '../../../src/domain/scoring/event.js';
import { aRun } from '../../builders.js';

/** A small seeded random generator (mulberry32), so a failure can be replayed by its seed. */
function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (/** @type {number} */ lo, /** @type {number} */ hi) =>
      lo + Math.floor(next() * (hi - lo + 1)),
    pick: (/** @type {readonly any[]} */ list) => list[Math.floor(next() * list.length)],
  };
}

const CLASSES = [
  { className: 'SS', paxClass: '', paxIndexE4: 8570 },
  { className: 'STR', paxClass: '', paxIndexE4: 8300 },
  { className: 'GS', paxClass: 'ST', paxIndexE4: 8000 },
  { className: 'HS', paxClass: 'ST', paxIndexE4: 7900 },
  { className: 'FUN', paxClass: '', paxIndexE4: 10000, isFun: true },
];
/** Ids for runs a change adds, never reused. */
let newId = 5000;
const PENALTIES = /** @type {const} */ (['', '', '', '', 'dnf', 'off', 'rerun']);

/** @param {ReturnType<typeof random>} r */
function anyEvent(r) {
  const participants = Array.from({ length: r.int(1, 25) }, (_, i) => {
    const cls = r.pick(CLASSES);
    return {
      id: i + 1,
      carNumber: String(i + 1),
      paxClass: '',
      isFun: false,
      isLadies: r.next() < 0.2,
      ...cls,
    };
  });
  /** @type {ReturnType<typeof aRun>[]} */
  const runs = [];
  const count = r.int(0, 120);
  for (let i = 0; i < count; i++) runs.push(anyRun(r, participants, i + 1));
  return { participants, runs };
}

/**
 * Times from a narrow band, so ties (and ties on next-best times) happen often.
 * @param {ReturnType<typeof random>} r @param {{ id: number }[]} participants @param {number} n
 */
function anyRun(r, participants, n) {
  const queued = r.next() < 0.1;
  return aRun({
    id: 1000 + n,
    participantId: r.pick(participants).id,
    runNumber: n,
    status: queued ? 'Q' : 'F',
    rawMs: queued ? 0 : 45000 + r.int(0, 20) * 250,
    cones: queued ? 0 : r.pick([0, 0, 0, 1, 2]),
    penalty: queued ? '' : r.pick(PENALTIES),
  });
}

/**
 * Changes a few runs the way the queue operations do: finish a queued car, call late cones,
 * change a time or penalty, add, delete or move a run to another driver. Returns the drivers
 * whose runs changed.
 * @param {ReturnType<typeof random>} r
 * @param {ReturnType<typeof anyEvent>} event
 */
function change(r, { participants, runs }) {
  const next = [...runs];
  /** @type {Set<number>} */
  const touched = new Set();
  const edits = r.int(1, 3);
  for (let i = 0; i < edits; i++) {
    const kind = r.int(0, 5);
    if (kind === 0 || next.length === 0) {
      const run = anyRun(r, participants, Math.max(0, ...next.map((x) => x.runNumber)) + 1);
      next.push({ ...run, id: newId++ });
      touched.add(run.participantId);
      continue;
    }
    const at = r.int(0, next.length - 1);
    const run = next[at];
    touched.add(run.participantId);
    if (kind === 1) {
      next.splice(at, 1);
    } else if (kind === 2) {
      next[at] = { ...run, status: 'F', rawMs: 45000 + r.int(0, 20) * 250 };
    } else if (kind === 3) {
      next[at] = { ...run, cones: run.cones + r.int(1, 2) };
    } else if (kind === 4) {
      next[at] = { ...run, penalty: r.pick(PENALTIES) };
    } else {
      const to = r.pick(participants).id;
      next[at] = { ...run, participantId: to };
      touched.add(to);
    }
  }
  return { runs: next, touched };
}

test('rescoring only the changed drivers always equals a full rescore', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = random(seed);
    const event = anyEvent(r);
    const eventRules = { conePenaltyMs: r.pick([1000, 2000]), maxRuns: r.pick([0, 0, 3, 4]) };
    const seasonRules = {
      classPoints: [20, 17, 15, 13, 11],
      paxPoints: [20, 17, 15],
      classMethod: /** @type {'table' | 'besttimediffpct'} */ (
        r.pick(['table', 'besttimediffpct'])
      ),
      minClassPoints: r.int(0, 2),
      minPaxPoints: r.int(0, 2),
    };
    let previous = scoreEvent({ ...event, eventRules, seasonRules });
    let runs = event.runs;
    for (let step = 0; step < 5; step++) {
      const changed = change(r, { participants: event.participants, runs });
      runs = changed.runs;
      const input = { participants: event.participants, runs, eventRules, seasonRules };
      const full = scoreEvent(input);
      const fast = rescoreDrivers({ ...input, previous, touched: changed.touched });
      const label = `seed ${seed}, step ${step}`;
      assert.deepEqual(fast.participants, full.participants, label);
      assert.deepEqual(fast.stats, full.stats, label);
      assert.deepEqual(
        fast.runs,
        full.runs.filter((run) => changed.touched.has(run.participantId)),
        label,
      );
      assert.deepEqual(fast.summaries, full.summaries, label);
      previous = fast;
    }
  }
});

test('with no previous totals every driver is worked out', () => {
  const r = random(7);
  const event = anyEvent(r);
  const input = {
    ...event,
    eventRules: { conePenaltyMs: 2000, maxRuns: 0 },
    seasonRules: {
      classPoints: [3, 2, 1],
      paxPoints: [3, 2, 1],
      classMethod: /** @type {const} */ ('table'),
      minClassPoints: 0,
      minPaxPoints: 0,
    },
  };
  assert.deepEqual(
    rescoreDrivers({ ...input, previous: null, touched: new Set() }),
    scoreEvent(input),
  );
});
