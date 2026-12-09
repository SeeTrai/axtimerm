// SPDX-License-Identifier: AGPL-3.0-only

// Reference model check (phase 5, P5.8, test plan section 3). The timer (`timer.js`) keeps cars on
// course as a FIFO of start stamps plus a list of split times per split timer, and works out
// elapsed time from clock stamps with wraparound. The model below is written differently on
// purpose: a plain list of cars, each with the true time it started and the splits it reached, and
// elapsed time taken from the true times rather than the stamps. Thousands of seeded random event
// scripts (starts, splits, finishes, resets, left course, clears, unplugs, TLink errors and
// resends) go through both, the timer by way of real bytes, and they must agree on every event.
// A failure prints its seed; repeat it with AXTIME_FUZZ_SEED=<seed>.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyFramer } from '../../src/hardware/framing.js';
import { decodeChunk } from '../../src/hardware/parsers/index.js';
import { applyMessage, createTimer, RESET_DEPTH, TLINK_ERRORS } from '../../src/hardware/timer.js';
import { CLOCK_DIGITS, encodeSteps, fuzzCases, seededRandom } from '../helpers/hardwareStream.js';

/** @typedef {import('../../src/hardware/framing.js').Device} Device */

/**
 * The model. Cars are `{ startT, splits }`, where `splits[k]` is the split time for split k+1:
 * a number, `null` for a split the car missed (closed), or missing while it may still come.
 * @param {Device} device
 * @param {number} splitCount
 */
function model(device, splitCount) {
  const tlink = device === 'tlink-direct';
  /** @type {{ startT: number, splits: (number | null | undefined)[] }[]} */
  let cars = [];
  /** @type {{ startT: number, splits: (number | null)[] }[]} */
  let finished = [];
  /** @type {string | null} */
  let lastStamp = null;
  let afterError = false;
  /** @type {Record<string, number> | null} */
  let battery = null;
  const warn = (/** @type {string} */ code, extra = {}) => ({ type: 'warning', code, ...extra });
  const forget = () => {
    cars = [];
    finished = [];
  };

  return {
    cars: () => cars,
    /**
     * @param {any} m a device message or operator action, with `t` the true time it happened
     * @returns {any[]}
     */
    apply(m) {
      switch (m.kind) {
        case 'start':
          if (tlink && afterError) {
            afterError = false;
            return [warn('start_ignored_after_error')];
          }
          if (tlink && m.stamp === lastStamp) return [warn('duplicate_start')];
          lastStamp = m.stamp;
          cars.push({ startT: m.t, splits: [] });
          return [{ type: 'start' }];
        case 'finish': {
          const car = cars.shift();
          if (!car) return [warn('finish_without_start')];
          const splits = Array.from({ length: splitCount }, (_, k) => car.splits[k] ?? null);
          finished = [...finished, { startT: car.startT, splits }].slice(-RESET_DEPTH);
          return [{ type: 'finish', rawMs: m.t - car.startT, splits }];
        }
        case 'split': {
          const k = m.index - 1;
          if (k >= splitCount) return [warn('split_not_configured')];
          const car = cars.find((c) => c.splits[k] === undefined);
          if (!car) return [warn('split_without_car')];
          car.splits[k] = m.t - car.startT;
          return [{ type: 'split', index: m.index, ms: car.splits[k] }];
        }
        case 'time':
          return device === 'jacircuits-normal'
            ? [{ type: 'finish', rawMs: m.ms, splits: [] }]
            : [];
        case 'resetStart':
          cars.pop();
          return [{ type: 'resetStart' }];
        case 'resetFinish': {
          const car = finished.pop();
          if (car) {
            // A missed split stays to come, unless a car now on course has already been given
            // that split: then it stays missed, so later splits keep going to the right car.
            const splits = car.splits.map((ms, k) =>
              ms === null && !cars.some((c) => c.splits[k] !== undefined) ? undefined : ms,
            );
            cars.unshift({ startT: car.startT, splits });
          }
          return [{ type: 'resetFinish' }];
        }
        case 'removeStart':
          cars = cars.filter((_, i) => i !== m.index);
          return [];
        case 'disconnected':
          forget();
          return [{ type: 'disconnected' }];
        case 'clear':
          forget();
          return [{ type: 'cleared' }];
        case 'error':
          if (m.sensor === 'A') afterError = true;
          return [
            warn('device_error', {
              sensor: m.sensor,
              deviceCode: m.code,
              message: `Sensor ${m.sensor} error E${m.code}: ${TLINK_ERRORS[m.code] ?? 'unknown error'}.`,
            }),
          ];
        case 'battery': {
          const same = battery && Object.keys(m.levels).every((k) => battery?.[k] === m.levels[k]);
          if (same) return [];
          battery = m.levels;
          return [{ type: 'battery', levels: m.levels }];
        }
        case 'invalidStart':
          return [warn('invalid_start')];
        default:
          return [];
      }
    },
  };
}

/** The parts of a timer event the model also knows (not stamps, not warning wording). */
function comparable(/** @type {any} */ e) {
  if (e.type === 'start') return { type: 'start' };
  if (e.type === 'finish') return { type: 'finish', rawMs: e.rawMs, splits: e.splits };
  if (e.type === 'warning' && e.code !== 'device_error') return { type: 'warning', code: e.code };
  return e;
}

/**
 * A random event script: device steps (sent as bytes) and operator actions, at increasing true
 * times. No car stays on course longer than ~10 minutes (a car left on course longer is taken
 * off it, as the Time Keeper's "Left course" does), so every time fits in one clock cycle and the
 * true time is the right answer.
 * @param {Device} device
 * @param {() => number} rng
 * @param {number} length
 * @param {ReturnType<typeof model>} probe a model run alongside, to see the cars on course
 * @param {number} clockStart the device clock at t = 0
 */
function* script(device, rng, length, probe, clockStart) {
  const chrono = device === 'jacircuits-chrono';
  const tlink = device === 'tlink-direct';
  const digits = CLOCK_DIGITS[device];
  let t = 1 + Math.floor(rng() * 5000);
  let lastStartT = /** @type {number | null} */ (null);
  for (let i = 0; i < length; i++) {
    t += 1 + Math.floor(rng() * (rng() < 0.8 ? 20000 : 120000));
    const stale = probe.cars().findIndex((c) => t - c.startT > 600000);
    if (stale !== -1) {
      yield { op: { kind: 'removeStart', index: stale } };
      continue;
    }
    const r = rng();
    if (device === 'jacircuits-normal') {
      if (r < 0.85) yield { step: { t, send: 'time', ms: 1 + Math.floor(rng() * 999998) } };
      else if (r < 0.93) yield { step: { t, send: 'resetFinish' } };
      else yield { step: { t, send: 'disconnect' } };
      continue;
    }
    if (r < 0.3) {
      lastStartT = t;
      yield { step: { t, send: 'start' } };
    } else if (r < 0.55) {
      yield { step: { t, send: 'finish' } };
    } else if (chrono && r < 0.72) {
      yield { step: { t, send: 'split', index: rng() < 0.75 ? 1 : 2 } };
    } else if (chrono && r < 0.77) {
      yield { step: { t, send: 'resetStart' } };
    } else if (chrono && r < 0.82) {
      yield { step: { t, send: 'resetFinish' } };
    } else if (chrono && r < 0.84) {
      yield { step: { t, send: 'disconnect' } };
    } else if (tlink && r < 0.7 && lastStartT !== null) {
      // The last start sent again: after a sensor A error, or as a plain duplicate.
      if (rng() < 0.5) yield { step: { t, send: 'error', sensor: 'A', code: 3 } };
      t += 1;
      // `trueT`: the stamp is the clock reading of that earlier start, so if the timer took it
      // as a new car, its time would run from then.
      const stamp = String((clockStart + lastStartT) % 10 ** digits).padStart(digits, '0');
      yield { step: { t, send: 'start', stamp, trueT: lastStartT } };
    } else if (tlink && r < 0.78) {
      yield { step: { t, send: 'error', sensor: 'B', code: 1 + Math.floor(rng() * 5) } };
    } else if (tlink && r < 0.84) {
      yield { step: { t, send: 'battery', levels: String(rng() < 0.5 ? 99999999 : 88889999) } };
    } else if (r < 0.9) {
      yield { op: { kind: 'removeStart', index: Math.floor(rng() * 4) } };
    } else if (r < 0.93) {
      yield { op: { kind: 'clear' } };
    } else {
      yield { op: { kind: rng() < 0.5 ? 'resetStart' : 'resetFinish' } };
    }
  }
}

/**
 * One seeded case: the script through the timer (as bytes) and the model, event by event.
 * @param {Device} device
 * @param {number} seed
 */
function runCase(device, seed) {
  const rng = seededRandom(seed);
  const splitCount = device === 'jacircuits-chrono' ? Math.floor(rng() * 3) : 0;
  const clockStart = Math.floor(rng() * 10 ** CLOCK_DIGITS[device]);
  const ref = model(device, splitCount);
  let timer = createTimer({ device, splitCount });
  let framer = emptyFramer();
  let compared = 0;
  for (const item of script(device, rng, 150, ref, clockStart)) {
    /** @type {any[]} */
    let messages;
    if (item.op) {
      messages = [item.op];
    } else {
      const bytes = encodeSteps(device, clockStart, [/** @type {any} */ (item.step)]).flatMap(
        (c) => c.bytes,
      );
      const decoded = decodeChunk(device, framer, bytes);
      framer = decoded.state;
      messages = decoded.messages;
    }
    for (const message of messages) {
      const got = applyMessage(timer, message);
      timer = got.state;
      const t = item.op ? 0 : (item.step.trueT ?? item.step.t);
      const expected = ref.apply({ ...message, t });
      assert.deepEqual(
        got.events.map(comparable),
        expected.map(comparable),
        `after ${JSON.stringify(item)}`,
      );
      compared += expected.length;
    }
    assert.equal(timer.starts.length, ref.cars().length, 'cars on course');
  }
  return compared;
}

for (const device of /** @type {Device[]} */ (Object.keys(CLOCK_DIGITS))) {
  test(`${device}: the timer agrees with the reference model on random event scripts`, () => {
    const first = Number(process.env.AXTIME_FUZZ_SEED) || 1;
    const cases = fuzzCases(500);
    let events = 0;
    for (let seed = first; seed < first + cases; seed++) {
      try {
        events += runCase(device, seed);
      } catch (err) {
        if (err instanceof Error) err.message = `AXTIME_FUZZ_SEED=${seed}: ${err.message}`;
        throw err;
      }
    }
    assert.ok(events > cases * 50, `only ${events} events compared`);
  });
}
