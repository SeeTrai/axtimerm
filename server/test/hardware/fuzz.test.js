// SPDX-License-Identifier: AGPL-3.0-only

// Fuzzing the pure timer layers (phase 5, P5.8): seeded random bytes and damaged copies of every
// fixture go through framing, parser and timer. Only invariants are checked: nothing throws,
// every frame and message is well formed, the state stays within its limits, and the result
// doesn't depend on how the bytes were split into reads. A failure prints its seed; run it again
// with AXTIME_FUZZ_SEED=<seed>. The nightly CI job raises the case count (AXTIME_FUZZ_CASES).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFramer, MAX_FRAME, splitFrames } from '../../src/hardware/framing.js';
import { applyMessage, RESET_DEPTH } from '../../src/hardware/timer.js';
import {
  CLOCK_DIGITS,
  fixtureCaptures,
  fuzzCases,
  mutate,
  randomBytes,
  randomFrames,
  randomReads,
  runStream,
  seededRandom,
} from '../helpers/hardwareStream.js';

/** @typedef {import('../../src/hardware/framing.js').Device} Device */
/** @typedef {import('../../src/hardware/timer.js').TimerState} TimerState */

const DEVICES = /** @type {Device[]} */ (Object.keys(CLOCK_DIGITS));
const FIRST_SEED = Number(process.env.AXTIME_FUZZ_SEED) || 1;

const MESSAGE_KINDS = new Set([
  'start',
  'finish',
  'split',
  'time',
  'resetStart',
  'resetFinish',
  'disconnected',
  'error',
  'invalidStart',
  'battery',
  'integrity',
  'malformed',
  'unknown',
]);
const EVENT_TYPES = new Set([
  'start',
  'finish',
  'split',
  'resetStart',
  'resetFinish',
  'disconnected',
  'cleared',
  'battery',
  'warning',
]);

/**
 * Framing invariants for one read: frames end with the terminator and fit the cap, an overflow
 * is exactly one byte over it, and the bytes kept for the next read never pass the cap.
 * @param {Device} device
 */
function checkFraming(device, chunks) {
  const terminator = device === 'tlink-direct' ? 13 : 10;
  let state = emptyFramer();
  const all = [];
  for (const chunk of chunks) {
    const result = splitFrames(device, state, chunk);
    for (const frame of result.frames) {
      if (frame.kind === 'frame') {
        assert.equal(frame.bytes.at(-1), terminator);
        assert.ok(frame.bytes.length <= MAX_FRAME + 1, `frame of ${frame.bytes.length} bytes`);
      } else if (frame.kind === 'overflow') {
        assert.equal(frame.bytes.length, MAX_FRAME + 1);
      } else {
        assert.equal(frame.kind, 'disconnected');
        assert.notEqual(device, 'tlink-direct');
      }
    }
    assert.ok(result.state.pending.length <= MAX_FRAME);
    state = result.state;
    all.push(...result.frames);
  }
  return { frames: all, state };
}

/**
 * Message invariants: a known kind, and stamps, times and levels of the right shape.
 * @param {Device} device
 * @param {import('../../src/hardware/parsers/messages.js').DeviceMessage} m
 */
function checkMessage(device, m) {
  assert.ok(MESSAGE_KINDS.has(m.kind), m.kind);
  const digits = CLOCK_DIGITS[device];
  if (m.kind === 'start' || m.kind === 'finish' || m.kind === 'split' || m.kind === 'invalidStart')
    assert.match(m.stamp, new RegExp(`^\\d{${digits}}$`));
  if (m.kind === 'time') assert.ok(Number.isInteger(m.ms) && m.ms > 0 && m.ms <= 999999);
  if (m.kind === 'battery') {
    assert.ok(Object.values(m.levels).every((l) => Number.isInteger(l) && l >= 0 && l <= 9));
  }
  if (m.kind === 'error') assert.ok(Number.isInteger(m.code) && m.code >= 0 && m.code <= 9);
  if (device !== 'tlink-direct') {
    assert.ok(!['error', 'invalidStart', 'battery', 'integrity'].includes(m.kind), m.kind);
  } else {
    assert.ok(!['time', 'resetStart', 'resetFinish', 'split', 'disconnected'].includes(m.kind));
  }
}

/**
 * Timer invariants after any message.
 * @param {TimerState} timer
 */
function checkTimer(timer) {
  assert.ok(timer.finished.length <= RESET_DEPTH);
  assert.equal(timer.splits.length, timer.splitCount);
  // Each split timer holds at most one time per car on course, so a split can't drift onto
  // another car.
  for (const bucket of timer.splits) assert.ok(bucket.length <= timer.starts.length);
}

/**
 * Event invariants: a known type; a finish time is whole ms within one clock cycle.
 * @param {Device} device
 * @param {import('../../src/hardware/timer.js').TimingEvent} e
 */
function checkEvent(device, e) {
  assert.ok(EVENT_TYPES.has(e.type), e.type);
  if (e.type === 'finish' || e.type === 'split') {
    const ms = e.type === 'finish' ? e.rawMs : e.ms;
    assert.ok(Number.isInteger(ms) && ms > 0 && ms <= 10 ** CLOCK_DIGITS[device], `time ${ms}`);
  }
  if (e.type === 'finish') assert.ok(e.splits.every((s) => s === null || Number.isInteger(s)));
  if (e.type === 'warning') assert.equal(typeof e.code, 'string');
}

/**
 * All the invariants for one byte stream, read whole and in random reads.
 * @param {Device} device
 * @param {number[]} bytes
 * @param {() => number} rng
 * @param {number} splitCount
 */
function checkStream(device, bytes, rng, splitCount) {
  checkFraming(device, [bytes]);
  const reads = randomReads(bytes, rng, 1 + Math.floor(rng() * 40));
  checkFraming(device, reads);
  const whole = runStream(device, [bytes], { splitCount });
  const split = runStream(device, reads, {
    splitCount,
    onState: (framer, timer) => {
      assert.ok(framer.pending.length <= MAX_FRAME);
      checkTimer(timer);
    },
  });
  assert.deepEqual(split.messages, whole.messages, 'messages depend on how reads were split');
  assert.deepEqual(split.events, whole.events, 'events depend on how reads were split');
  for (const m of whole.messages) checkMessage(device, m);
  for (const e of whole.events) checkEvent(device, e);
}

/** @param {string} label @param {number} seed @param {() => void} fn */
function withSeed(label, seed, fn) {
  try {
    fn();
  } catch (err) {
    if (err instanceof Error) err.message = `${label}, AXTIME_FUZZ_SEED=${seed}: ${err.message}`;
    throw err;
  }
}

for (const device of DEVICES) {
  test(`${device}: random bytes never break framing, parser or timer`, () => {
    const cases = fuzzCases(200);
    for (let seed = FIRST_SEED; seed < FIRST_SEED + cases; seed++) {
      withSeed(device, seed, () => {
        const rng = seededRandom(seed);
        // Half the cases are plain noise, half are device-shaped frames, damaged a little.
        const bytes =
          seed % 2 === 0
            ? randomBytes(rng, 1 + Math.floor(rng() * 400))
            : mutate(randomFrames(device, rng, 1 + Math.floor(rng() * 60)), rng, 30);
        checkStream(device, bytes, rng, Math.floor(rng() * 3));
      });
    }
  });
}

test('damaged copies of every fixture never break framing, parser or timer', () => {
  const fixtures = fixtureCaptures();
  const cases = fuzzCases(20);
  for (const { device, name, capture } of fixtures) {
    const bytes = Array.from(Buffer.concat(capture.chunks.map((c) => c.bytes)));
    for (let seed = FIRST_SEED; seed < FIRST_SEED + cases; seed++) {
      withSeed(`${device}/${name}`, seed, () => {
        const rng = seededRandom(seed);
        checkStream(
          device,
          mutate(bytes, rng, 5 + Math.floor(rng() * 50)),
          rng,
          capture.header.splits,
        );
      });
    }
  }
});

test('operator actions mixed into random timer messages keep the timer consistent', () => {
  const cases = fuzzCases(50);
  for (const device of DEVICES) {
    const digits = CLOCK_DIGITS[device];
    for (let seed = FIRST_SEED; seed < FIRST_SEED + cases; seed++) {
      withSeed(device, seed, () => {
        const rng = seededRandom(seed);
        const stamp = () => String(Math.floor(rng() * 10 ** digits)).padStart(digits, '0');
        const pick = () => {
          const r = rng();
          if (r < 0.25) return { kind: 'start', stamp: stamp() };
          if (r < 0.45) return { kind: 'finish', stamp: stamp() };
          if (r < 0.6) return { kind: 'split', index: rng() < 0.5 ? 1 : 2, stamp: stamp() };
          if (r < 0.67) return { kind: 'resetStart' };
          if (r < 0.74) return { kind: 'resetFinish' };
          if (r < 0.8) return { kind: 'removeStart', index: Math.floor(rng() * 4) };
          if (r < 0.83) return { kind: 'clear' };
          if (r < 0.86) return { kind: 'disconnected' };
          if (r < 0.92) return { kind: 'error', sensor: rng() < 0.5 ? 'A' : 'B', code: 3 };
          if (r < 0.96) return { kind: 'time', ms: 1 + Math.floor(rng() * 999999) };
          return { kind: 'battery', levels: { A: Math.floor(rng() * 10) } };
        };
        let { timer } = runStream(device, [], { splitCount: Math.floor(rng() * 3) });
        for (let i = 0; i < 300; i++) {
          const message = /** @type {any} */ (pick());
          const before = structuredClone(timer);
          const applied = applyMessage(timer, message);
          assert.deepEqual(timer, before, 'applyMessage changed the state it was given');
          timer = applied.state;
          checkTimer(timer);
          for (const e of applied.events) checkEvent(device, e);
        }
      });
    }
  }
});
