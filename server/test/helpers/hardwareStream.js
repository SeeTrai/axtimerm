// SPDX-License-Identifier: AGPL-3.0-only

// Timer byte streams for the hardware hardening tests (phase 5, P5.8): the plan's "synthetic
// stream generator". A test describes what happens physically (starts, splits, finishes at times
// it chooses), and gets back the exact bytes the device would send, encoded by the same code that
// writes the derived fixtures (scripts/derive-hardware-fixtures.js). It also runs bytes through
// the pure layers (framing → parser → timer), mutates streams for fuzzing, and works out what a
// stream turns into when the port is opened at the wrong baud rate.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLOCK_DIGITS, stepChunks } from '../../../scripts/derive-hardware-fixtures.js';
import { parseCapture } from '../../src/hardware/capture.js';
import { emptyFramer } from '../../src/hardware/framing.js';
import { decodeChunk } from '../../src/hardware/parsers/index.js';
import { applyMessage, createTimer } from '../../src/hardware/timer.js';

export { seededRandom } from '../../src/domain/demo.js';
export { CLOCK_DIGITS };

/** @typedef {import('../../src/hardware/framing.js').Device} Device */
/** @typedef {import('../fixtures/hardware/scenarios.js').Step} Step */
/** @typedef {import('../../src/hardware/parsers/messages.js').DeviceMessage} DeviceMessage */
/** @typedef {import('../../src/hardware/timer.js').TimingEvent} TimingEvent */
/** @typedef {import('../../src/hardware/timer.js').TimerState} TimerState */

/**
 * How many random cases a property test runs: a fixed number in `npm test`, many more when the
 * nightly job sets AXTIME_FUZZ_CASES.
 * @param {number} normal
 */
export function fuzzCases(normal) {
  const n = Number(process.env.AXTIME_FUZZ_CASES);
  return Number.isInteger(n) && n > 0 ? n : normal;
}

const FIXTURES = fileURLToPath(new URL('../fixtures/hardware/', import.meta.url));

/**
 * Every timer fixture (derived and, once they exist, captured), parsed.
 * @returns {{ device: Device, name: string, capture: import('../../src/hardware/capture.js').Capture }[]}
 */
export function fixtureCaptures() {
  return Object.keys(CLOCK_DIGITS).flatMap((device) =>
    readdirSync(path.join(FIXTURES, device))
      .filter((name) => name.endsWith('.axtcap'))
      .sort()
      .map((name) => ({
        device: /** @type {Device} */ (device),
        name,
        capture: parseCapture(readFileSync(path.join(FIXTURES, device, name), 'utf8')),
      })),
  );
}

/**
 * The bytes a device sends for `steps`, in time order, as one read per step.
 * @param {Device} device
 * @param {number} clockStart the device clock reading at t = 0
 * @param {Step[]} steps
 * @returns {{ t: number, bytes: number[] }[]}
 */
export function encodeSteps(device, clockStart, steps) {
  const scenario = /** @type {any} */ ({ name: 'generated', device, clockStart, splits: 0 });
  return steps
    .flatMap((step) => stepChunks(scenario, step))
    .sort((a, b) => a.t - b.t)
    .map(({ t, bytes }) => ({ t, bytes }));
}

/**
 * Runs reads through framing, parser and timer, the way the manager does, and checks after
 * every read that the state stays within its limits (`onState`).
 * @param {Device} device
 * @param {Iterable<ArrayLike<number>>} chunks
 * @param {{ splitCount?: number, timer?: TimerState,
 *   onState?: (framer: import('../../src/hardware/framing.js').FramerState, timer: TimerState) => void }} [options]
 */
export function runStream(device, chunks, { splitCount = 0, timer, onState } = {}) {
  let framer = emptyFramer();
  let state = timer ?? createTimer({ device, splitCount });
  /** @type {DeviceMessage[]} */
  const messages = [];
  /** @type {TimingEvent[]} */
  const events = [];
  for (const chunk of chunks) {
    const decoded = decodeChunk(device, framer, chunk);
    framer = decoded.state;
    for (const message of decoded.messages) {
      messages.push(message);
      const applied = applyMessage(state, message);
      state = applied.state;
      events.push(...applied.events);
    }
    onState?.(framer, state);
  }
  return { messages, events, framer, timer: state };
}

/**
 * Splits bytes into reads of random sizes (1 to `max`), the way a serial port hands them over.
 * @param {ArrayLike<number>} bytes
 * @param {() => number} rng
 * @param {number} max
 * @returns {number[][]}
 */
export function randomReads(bytes, rng, max) {
  const all = Array.from(bytes);
  const reads = [];
  for (let i = 0; i < all.length; ) {
    const size = 1 + Math.floor(rng() * max);
    reads.push(all.slice(i, i + size));
    i += size;
  }
  return reads;
}

/**
 * `count` random bytes. Half the time they lean towards the bytes timers use (digits, flags,
 * CR, LF, 248), so random input reaches the parsers' deeper branches and not only "malformed".
 * @param {() => number} rng
 * @param {number} count
 */
export function randomBytes(rng, count) {
  const likely = [...'0123456789ABCDSZEW'].map((c) => c.charCodeAt(0)).concat([10, 13, 128, 248]);
  return Array.from({ length: count }, () =>
    rng() < 0.5 ? likely[Math.floor(rng() * likely.length)] : Math.floor(rng() * 256),
  );
}

/**
 * `count` random frames shaped like the device's own (random flags, stamps, codes and levels),
 * so random input also reaches starts, finishes, splits and resets.
 * @param {Device} device
 * @param {() => number} rng
 * @param {number} count
 */
export function randomFrames(device, rng, count) {
  const digits = (/** @type {number} */ n) =>
    Array.from({ length: n }, () => String(Math.floor(rng() * 10))).join('');
  const pick = (/** @type {string[]} */ list) => list[Math.floor(rng() * list.length)];
  const ascii = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0));
  /** @type {number[]} */
  const out = [];
  for (let i = 0; i < count; i++) {
    if (device === 'tlink-direct') {
      const text = pick([
        `A${digits(9)}`,
        `B${digits(9)}`,
        `ZB${digits(8)}`,
        `ZW${digits(8)}`,
        `${pick([...'ABCDEFGZ'])}E${digits(1)}0000000`,
        'A000000000',
      ]);
      out.push(...ascii(text), 13);
    } else if (rng() < 0.05) {
      out.push(248);
    } else {
      const flag =
        device === 'jacircuits-normal' && rng() < 0.8 ? 128 : pick([...'ABCDS']).charCodeAt(0);
      const stamp = rng() < 0.1 ? '000000' : digits(6);
      out.push(rng() < 0.2 ? 128 : flag, ...ascii(stamp), 13, 10);
    }
  }
  return out;
}

/**
 * A damaged copy of a stream: flipped bits, dropped bytes and doubled bytes, about one in
 * `every` bytes.
 * @param {ArrayLike<number>} bytes
 * @param {() => number} rng
 * @param {number} [every]
 * @returns {number[]}
 */
export function mutate(bytes, rng, every = 20) {
  const out = [];
  for (const byte of Array.from(bytes)) {
    if (rng() >= 1 / every) {
      out.push(byte);
      continue;
    }
    const kind = Math.floor(rng() * 3);
    if (kind === 0) out.push(byte ^ (1 << Math.floor(rng() * 8)));
    else if (kind === 2) out.push(byte, byte);
    // kind 1: the byte is lost.
  }
  return out;
}

/**
 * The device's writes behind a capture's reads. A capture records host reads, and one write can
 * arrive in several reads at the same time (the fixtures split some frames that way); those
 * belong together on the wire, with no pause inside the frame.
 * @param {readonly { t: number, bytes: ArrayLike<number> }[]} chunks
 * @returns {number[][]}
 */
export function deviceWrites(chunks) {
  /** @type {{ t: number, bytes: number[] }[]} */
  const writes = [];
  for (const { t, bytes } of chunks) {
    const last = writes.at(-1);
    if (last && last.t === t) last.bytes.push(...Array.from(bytes));
    else writes.push({ t, bytes: Array.from(bytes) });
  }
  return writes.map((w) => w.bytes);
}

/**
 * What a UART set to `readBaud` receives when the device sends `bytes` at `sentBaud` (8 data
 * bits, no parity, 1 stop bit, least significant bit first). The line idles high between reads.
 * The receiver waits for a falling edge, samples each bit in the middle of its own bit time, and
 * hands the byte over even when the stop bit is wrong (the worst case: some drivers drop those).
 * @param {readonly ArrayLike<number>[]} reads the device's writes (see `deviceWrites`); the line
 *   idles between them, and never inside one
 * @param {number} sentBaud
 * @param {number} readBaud
 * @param {number} [idleBits] idle time between writes, in sent bit times
 * @returns {number[]}
 */
export function atBaud(reads, sentBaud, readBaud, idleBits = 20) {
  // The line as (time, level) changes, in units of one sent bit.
  /** @type {{ at: number, level: 0 | 1 }[]} */
  const changes = [{ at: 0, level: 1 }];
  let t = idleBits;
  const set = (/** @type {0 | 1} */ level) => {
    if (changes.at(-1)?.level !== level) changes.push({ at: t, level });
    t += 1;
  };
  for (const read of reads) {
    for (const byte of Array.from(read)) {
      set(0);
      for (let bit = 0; bit < 8; bit++) set(/** @type {0 | 1} */ ((byte >> bit) & 1));
      set(1);
    }
    t += idleBits;
  }
  const end = t;
  const levelAt = (/** @type {number} */ at) => {
    let lo = 0;
    let hi = changes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (changes[mid].at <= at) lo = mid;
      else hi = mid - 1;
    }
    return changes[lo].level;
  };
  const bit = sentBaud / readBaud; // one read bit, in sent bits
  /** @type {number[]} */
  const out = [];
  let i = 1;
  while (i < changes.length) {
    const edge = changes[i];
    if (edge.level !== 0) {
      i++;
      continue;
    }
    const startAt = edge.at;
    if (startAt + 10 * bit > end) break;
    let byte = 0;
    for (let b = 0; b < 8; b++) byte |= levelAt(startAt + (1.5 + b) * bit) << b;
    out.push(byte);
    // The next byte starts at the first falling edge after the middle of the stop bit. Levels
    // alternate, so if the line is still low there (a framing error), the loop first skips the
    // rise, like a UART waiting for the line to go idle.
    const stopAt = startAt + 9.5 * bit;
    while (i < changes.length && changes[i].at <= stopAt) i++;
  }
  return out;
}

/**
 * @typedef {object} CarRun one car's run as it physically happens
 * @property {number} rawMs time from start to finish
 * @property {number} [splitMs] time from start to split 1 (JaCircuits Chrono with a split)
 * @property {number} [after] index of an earlier car that must have finished before this one
 *   starts (the same driver: a driver is queued once at a time)
 *
 * @typedef {Step & { car?: number, role?: 'start' | 'finish' }} DayStep a step, tagged with the
 *   car (index into `runs`) when it is that car's real start or finish
 */

/**
 * An event day: the cars in `runs` start one after another with several on course at once (no
 * car passes another, as on an autocross course), plus what goes wrong on a real day, each
 * chosen by `rng`: false starts undone with reset start, false finishes undone with reset finish,
 * the timer unplugged between cars (JaCircuits), TLink start sensor errors followed by the
 * resent start, duplicate TLink starts and battery reports. Returns the device's steps and, per
 * car, the finish the timer must end up reporting.
 * @param {{ device: Device, runs: CarRun[], rng: () => number, splitCount?: number,
 *   gapMs?: [number, number], maxOnCourse?: number, mishaps?: number, clockStart?: number }} options
 *   `gapMs`: the starter's wait between cars (min, max); `mishaps`: chance of each mishap per car;
 *   `clockStart`: the device clock at t = 0 (pass the same to `encodeSteps`)
 * @returns {{ steps: DayStep[], expected: { rawMs: number, splits: (number | null)[] }[],
 *   warnings: string[] }}
 */
export function eventDay({
  device,
  runs,
  rng,
  splitCount = 0,
  gapMs = [12000, 30000],
  maxOnCourse = 3,
  mishaps = 0.03,
  clockStart = 0,
}) {
  const chrono = device === 'jacircuits-chrono';
  const tlink = device === 'tlink-direct';
  const useSplit = chrono && splitCount > 0;
  /** @type {DayStep[]} */
  const steps = [];
  /** @type {string[]} */
  const warnings = [];
  /** @type {{ start: number, split: number | null, finish: number }[]} */
  const timeline = [];
  const between = (/** @type {number} */ lo, /** @type {number} */ hi) =>
    lo + Math.floor(rng() * (hi - lo));
  let t = 1000;
  let lastStartStamp = /** @type {number | null} */ (null);
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const prev = timeline[i - 1];
    let start = t + between(gapMs[0], gapMs[1]);
    // No passing: a car finishes (and reaches the split) after the car ahead of it.
    if (prev) {
      start = Math.max(start, prev.finish + 500 - run.rawMs);
      // Splits pair with cars by position, so this car reaches the split after the car ahead
      // did, or, when that car never trips it, after that car has left the course.
      if (useSplit && run.splitMs !== undefined) {
        start = Math.max(start, (prev.split ?? prev.finish) + 200 - run.splitMs);
      }
    }
    if (run.after !== undefined) start = Math.max(start, timeline[run.after].finish + 500);
    // The starter holds the next car while the course is full.
    const ahead = timeline.slice(Math.max(0, i - maxOnCourse), i);
    if (ahead.length === maxOnCourse) start = Math.max(start, ahead[0].finish + 200);
    const onCourseAt = (/** @type {number} */ at) =>
      timeline.filter((c) => c.start <= at && c.finish >= at).length;

    // Mishaps before this car's start, in the quiet moment before it.
    if (!tlink && rng() < mishaps && onCourseAt(start - 3000) === 0 && start - 3000 > t) {
      // Unplugged and plugged back in with nobody on course.
      steps.push({ t: start - 3000, send: 'disconnect' });
    }
    if (chrono && rng() < mishaps) {
      // Someone walks through the start beam; the operator presses reset start.
      steps.push({ t: start - 1500, send: 'start' }, { t: start - 1000, send: 'resetStart' });
    }
    if (tlink && lastStartStamp !== null && rng() < mishaps) {
      // A start sensor error; the TLink then sends its last start again, which is ignored.
      steps.push(
        { t: start - 1500, send: 'error', sensor: 'A', code: 3 },
        { t: start - 1400, send: 'start', stamp: stampOf(device, clockStart + lastStartStamp) },
      );
      warnings.push('device_error', 'start_ignored_after_error');
    }
    if (tlink && rng() < mishaps / 2) {
      steps.push({ t: start - 2000, send: 'battery', levels: String(between(10000000, 99999999)) });
    }

    const finish = start + run.rawMs;
    const split = useSplit && run.splitMs !== undefined ? start + run.splitMs : null;
    timeline.push({ start, split, finish });
    if (device !== 'jacircuits-normal') {
      steps.push({ t: start, send: 'start', car: i, role: 'start' });
      lastStartStamp = start;
    }
    if (tlink && rng() < mishaps) {
      // The same start twice (a resend): ignored as a duplicate.
      steps.push({ t: start + 100, send: 'start', stamp: stampOf(device, clockStart + start) });
      warnings.push('duplicate_start');
    }
    if (split !== null) steps.push({ t: split, send: 'split', index: 1 });
    // A false finish just before the real one, undone with reset finish. Only when this car is
    // the oldest on course then, so the false finish is paired with it.
    const falseAt = finish - 1500;
    if (
      !tlink &&
      device !== 'jacircuits-normal' &&
      rng() < mishaps &&
      (!prev || prev.finish < falseAt - 200) &&
      (split === null || split < falseAt) &&
      falseAt > start
    ) {
      steps.push({ t: falseAt, send: 'finish' }, { t: falseAt + 300, send: 'resetFinish' });
    }
    if (device === 'jacircuits-normal') {
      steps.push({ t: finish, send: 'time', ms: run.rawMs, car: i, role: 'finish' });
    } else {
      /** @type {DayStep} */
      const step = { t: finish, send: 'finish', car: i, role: 'finish' };
      if (chrono && run.rawMs <= 999999) step.displayMs = run.rawMs;
      steps.push(step);
    }
    t = start;
  }
  steps.sort((a, b) => a.t - b.t);
  return {
    steps,
    expected: runs.map((run) => ({
      rawMs: run.rawMs,
      // Only split 1 is ever tripped; a second split timer reports every car as missing it.
      splits: chrono
        ? Array.from({ length: splitCount }, (_, k) =>
            k === 0 && useSplit ? (run.splitMs ?? null) : null,
          )
        : [],
    })),
    warnings,
  };
}

/**
 * The device clock stamp for a clock reading.
 * @param {Device} device
 * @param {number} t
 */
function stampOf(device, t) {
  const digits = CLOCK_DIGITS[device];
  return String(t % 10 ** digits).padStart(digits, '0');
}

/**
 * The finishes that stand after a stream: each reset finish takes back the finish before it.
 * @param {TimingEvent[]} events
 */
export function standingFinishes(events) {
  /** @type {{ rawMs: number, splits: (number | null)[] }[]} */
  const out = [];
  for (const e of events) {
    if (e.type === 'finish') out.push({ rawMs: e.rawMs, splits: e.splits });
    else if (e.type === 'resetFinish') out.pop();
  }
  return out;
}
