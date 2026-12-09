// SPDX-License-Identifier: AGPL-3.0-only

// A whole event day through the pure timer layers (phase 5, P5.8, test plan section 3): about
// 1,500 runs over 8 hours with several cars on course, clock wraparounds, false starts and
// finishes undone with the reset buttons, unplugs, TLink start errors, duplicate starts and
// battery reports. Every car must end up with its own time, the run must be fast (under a second
// for the day), and the state must stay small however long the day is.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_FRAME } from '../../src/hardware/framing.js';
import { RESET_DEPTH } from '../../src/hardware/timer.js';
import {
  CLOCK_DIGITS,
  encodeSteps,
  eventDay,
  randomReads,
  runStream,
  seededRandom,
  standingFinishes,
} from '../helpers/hardwareStream.js';

const RUNS = 1500;
const EIGHT_HOURS = 8 * 3600 * 1000;

/**
 * @param {import('../../src/hardware/framing.js').Device} device
 * @param {number} splitCount
 * @param {number} seed
 */
function day(device, splitCount, seed) {
  const rng = seededRandom(seed);
  const runs = Array.from({ length: RUNS }, () => {
    const rawMs = 40000 + Math.floor(rng() * 30000);
    return { rawMs, splitMs: Math.floor(rawMs * (0.4 + rng() * 0.1)) };
  });
  const clockStart = Math.floor(rng() * 10 ** CLOCK_DIGITS[device]);
  const plan = eventDay({
    device,
    runs,
    rng,
    splitCount,
    gapMs: [14000, 24000],
    mishaps: 0.05,
    clockStart,
  });
  const chunks = encodeSteps(device, clockStart, plan.steps);
  // Real reads: the device's writes cut at random places.
  const bytes = chunks.flatMap((c) => c.bytes);
  return { plan, chunks, reads: randomReads(bytes, rng, 24) };
}

test('eventDay: a car without a split holds the next car until it has left the course', () => {
  // Car 0 never trips the split; car 1 would reach it 10 s after its start. If car 1 passed the
  // split while car 0 was still on course, the timer would give car 0 that split.
  const rng = seededRandom(7);
  for (const splitCount of [1, 2]) {
    const plan = eventDay({
      device: 'jacircuits-chrono',
      runs: [{ rawMs: 60000 }, { rawMs: 40000, splitMs: 10000 }],
      rng,
      splitCount,
      gapMs: [1000, 1001],
      mishaps: 0,
    });
    const { events } = runStream(
      'jacircuits-chrono',
      encodeSteps('jacircuits-chrono', 0, plan.steps).map((c) => c.bytes),
      { splitCount },
    );
    assert.deepEqual(standingFinishes(events), plan.expected);
    assert.deepEqual(plan.expected, [
      { rawMs: 60000, splits: Array(splitCount).fill(null) },
      { rawMs: 40000, splits: splitCount === 1 ? [10000] : [10000, null] },
    ]);
  }
});

for (const [device, splitCount] of /** @type {const} */ ([
  ['jacircuits-chrono', 2],
  ['jacircuits-normal', 0],
  ['tlink-direct', 0],
])) {
  test(`${device}: an 8-hour, ${RUNS}-run event day times every car right`, () => {
    const { plan, chunks, reads } = day(device, splitCount, 2026);
    const length = chunks.at(-1).t - chunks[0].t;
    assert.ok(length >= EIGHT_HOURS * 0.9, `the day lasts ${(length / 3600000).toFixed(1)} h`);
    if (device !== 'tlink-direct') {
      // JaCircuits' 6-digit clock wraps every 1,000 s: about 29 times in 8 hours.
      assert.ok(length / 10 ** 6 > 25);
    }

    let maxPending = 0;
    let maxOnCourse = 0;
    let maxFinished = 0;
    const began = performance.now();
    const { events, timer } = runStream(device, reads, {
      splitCount,
      onState: (framer, state) => {
        maxPending = Math.max(maxPending, framer.pending.length);
        maxOnCourse = Math.max(maxOnCourse, state.starts.length);
        maxFinished = Math.max(maxFinished, state.finished.length);
      },
    });
    const ms = performance.now() - began;

    assert.deepEqual(standingFinishes(events), plan.expected);
    assert.deepEqual(
      events.filter((e) => e.type === 'warning').map((e) => /** @type {any} */ (e).code),
      plan.warnings,
    );
    // The mishaps happened (the seed gives some of each).
    const types = new Set(events.map((e) => /** @type {string} */ (e.type)));
    if (device === 'jacircuits-chrono') {
      for (const type of ['resetStart', 'resetFinish', 'disconnected', 'split']) {
        assert.ok(types.has(type), type);
      }
    }
    if (device === 'tlink-direct') {
      assert.ok(types.has('battery'));
      assert.ok(plan.warnings.includes('duplicate_start'));
      assert.ok(plan.warnings.includes('start_ignored_after_error'));
    }
    // Flat memory: the state never grows with the length of the day.
    assert.ok(maxPending <= MAX_FRAME);
    assert.ok(maxOnCourse <= 4, `${maxOnCourse} cars on course at once`);
    assert.ok(maxFinished <= RESET_DEPTH);
    assert.equal(timer.starts.length, 0, 'nobody left on course');
    assert.ok(ms < 1000, `took ${ms.toFixed(0)} ms`);
  });
}
