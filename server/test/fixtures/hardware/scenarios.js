// SPDX-License-Identifier: GPL-3.0-only

// Derived timer scenarios (phase 5, P5.1). Nobody on the project has captured bytes from a real
// timer yet, so these describe what each device sends according to rm 2.3.7's
// lib/hardwareEvents.js (protocol comments and parsers, summarized in rm-findings.md §4).
// scripts/derive-hardware-fixtures.js turns each scenario into a `.axtcap` byte stream and a
// `.truth.json` file in this folder. They are DERIVED, NOT CAPTURED: see README.md for the
// assumptions behind them, and replace or add to them once real captures exist.
//
// `steps` are what the device sends, at `t` ms after the capture starts. A device clock stamp is
// (clockStart + t) mod 10^digits, in ms. `truth` is written by hand: what the timer state machine
// (P5.3) must report for the stream. Times in `truth` are worked out from the step times, not from
// any code.

/**
 * @typedef {'jacircuits-chrono' | 'jacircuits-normal' | 'tlink-direct'} Device
 *
 * @typedef {object} Step
 * @property {number} t ms since the capture started
 * @property {'start' | 'finish' | 'split' | 'resetStart' | 'resetFinish' | 'time' | 'disconnect'
 *   | 'error' | 'battery' | 'integrity'} [send] a device message (omit with `bytes`)
 * @property {string} [stamp] clock stamp to send instead of the clock reading (TLink duplicates)
 * @property {1 | 2} [index] split number (JaCircuits Chrono `C` = 1, `D` = 2)
 * @property {number} [ms] time sent by `time` (JaCircuits Normal)
 * @property {number} [displayMs] JaCircuits Chrono: the time frame (128) sent after a finish
 * @property {string} [sensor] TLink sensor letter for `error`
 * @property {number} [code] TLink error code for `error`
 * @property {string} [levels] TLink: 8 characters for sensors A–G and Z (`battery`, `integrity`)
 * @property {number[]} [bytes] raw bytes (noise or a malformed frame) instead of `send`
 * @property {number[]} [cut] byte offsets where the serial read splits this step into chunks
 *
 * @typedef {{ type: 'start' }
 *   | { type: 'finish', rawMs: number, splits: (number | null)[] }
 *   | { type: 'split', index: number, ms: number }
 *   | { type: 'resetStart' }
 *   | { type: 'resetFinish' }
 *   | { type: 'disconnected' }
 *   | { type: 'battery', levels: Record<string, number> }
 *   | { type: 'warning', code: WarningCode, sensor?: string, deviceCode?: number }} TruthEvent
 *
 * @typedef {'malformed_frame' | 'unknown_frame' | 'finish_without_start' | 'split_without_car'
 *   | 'split_not_configured' | 'device_error' | 'start_ignored_after_error' | 'duplicate_start'
 *   | 'invalid_start'} WarningCode
 *
 * @typedef {object} Scenario
 * @property {string} name file name, without extension
 * @property {Device} device
 * @property {number} splits split timers configured for the event
 * @property {number} clockStart device clock reading at t = 0
 * @property {string} notes what physically happens, in words
 * @property {Step[]} steps
 * @property {TruthEvent[]} truth
 */

/** Every event type and warning code a truth file may use (P5.3 builds the timer around these). */
export const TRUTH_TYPES = [
  'start',
  'finish',
  'split',
  'resetStart',
  'resetFinish',
  'disconnected',
  'battery',
  'warning',
];
/** @type {WarningCode[]} */
export const WARNING_CODES = [
  'malformed_frame',
  'unknown_frame',
  'finish_without_start',
  'split_without_car',
  'split_not_configured',
  'device_error',
  'start_ignored_after_error',
  'duplicate_start',
  'invalid_start',
];

// Ten ordinary runs, one car at a time, a minute apart.
const TEN_RUNS_MS = [45123, 46874, 44012, 51230, 47999, 43567, 49001, 45500, 46250, 44444];

/**
 * Start/finish steps for ten single cars on course (with the Chrono time frame when asked).
 * @param {{ displayFrame?: boolean }} [opts]
 * @returns {Step[]}
 */
function tenRuns({ displayFrame = false } = {}) {
  return TEN_RUNS_MS.flatMap((ms, i) => {
    const start = 1000 + i * 60000;
    /** @type {Step} */
    const finish = { t: start + ms, send: 'finish' };
    if (displayFrame) finish.displayMs = ms;
    return [{ t: start, send: 'start' }, finish];
  });
}

/** @returns {TruthEvent[]} */
function tenRunsTruth() {
  return TEN_RUNS_MS.flatMap((ms) => [
    { type: 'start' },
    { type: 'finish', rawMs: ms, splits: [] },
  ]);
}

/** @param {number} ms @param {(number | null)[]} [splits] @returns {TruthEvent} */
const finish = (ms, splits = []) => ({ type: 'finish', rawMs: ms, splits });
/** @type {TruthEvent} */
const start = { type: 'start' };
/** @param {string} code @param {object} [extra] @returns {TruthEvent} */
const warning = (code, extra = {}) =>
  /** @type {TruthEvent} */ ({ type: 'warning', code, ...extra });

const ascii = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0));

/** @type {Scenario[]} */
export const SCENARIOS = [
  // ---------------------------------------------------------------- JaCircuits Chrono
  {
    name: 'ten-runs',
    device: 'jacircuits-chrono',
    splits: 0,
    clockStart: 100000,
    notes:
      'Ten cars, one at a time. Each finish is followed by the time frame (128) the device sends for its display.',
    steps: tenRuns({ displayFrame: true }),
    truth: tenRunsTruth(),
  },
  {
    name: 'two-cars-on-course',
    device: 'jacircuits-chrono',
    splits: 1,
    clockStart: 500000,
    notes:
      'Car A starts, car B starts 20 s later, A then B pass the split and finish, then car C runs alone. Splits pair with cars by position.',
    steps: [
      { t: 0, send: 'start' },
      { t: 20000, send: 'start' },
      { t: 21500, send: 'split', index: 1 },
      { t: 41000, send: 'split', index: 1 },
      { t: 45000, send: 'finish', displayMs: 45000 },
      { t: 64500, send: 'finish', displayMs: 44500 },
      { t: 70000, send: 'start' },
      { t: 92000, send: 'split', index: 1 },
      { t: 116100, send: 'finish', displayMs: 46100 },
    ],
    truth: [
      start,
      start,
      { type: 'split', index: 1, ms: 21500 },
      { type: 'split', index: 1, ms: 21000 },
      finish(45000, [21500]),
      finish(44500, [21000]),
      start,
      { type: 'split', index: 1, ms: 22000 },
      finish(46100, [22000]),
    ],
  },
  {
    name: 'two-splits',
    device: 'jacircuits-chrono',
    splits: 2,
    clockStart: 250000,
    notes:
      'Split 1 is tripped with no car on course. Then three cars run one at a time with two splits; the second car misses split 2.',
    steps: [
      { t: 500, send: 'split', index: 1 },
      { t: 1000, send: 'start' },
      { t: 16000, send: 'split', index: 1 },
      { t: 32000, send: 'split', index: 2 },
      { t: 48250, send: 'finish', displayMs: 47250 },
      { t: 61000, send: 'start' },
      { t: 76500, send: 'split', index: 1 },
      { t: 109000, send: 'finish', displayMs: 48000 },
      { t: 121000, send: 'start' },
      { t: 137000, send: 'split', index: 1 },
      { t: 153000, send: 'split', index: 2 },
      { t: 169000, send: 'finish', displayMs: 48000 },
    ],
    truth: [
      warning('split_without_car'),
      start,
      { type: 'split', index: 1, ms: 15000 },
      { type: 'split', index: 2, ms: 31000 },
      finish(47250, [15000, 31000]),
      start,
      { type: 'split', index: 1, ms: 15500 },
      finish(48000, [15500, null]),
      start,
      { type: 'split', index: 1, ms: 16000 },
      { type: 'split', index: 2, ms: 32000 },
      finish(48000, [16000, 32000]),
    ],
  },
  {
    name: 'reset-start-and-finish',
    device: 'jacircuits-chrono',
    splits: 1,
    clockStart: 300000,
    notes:
      'Car A starts; a worker walks through the start 5 s later and the timer operator presses reset start (S). A passes the split; someone crosses the finish at 30 s and the operator presses reset finish (time frame 000000), which puts A and its split back on course. A finishes at 47 s, then car B runs normally.',
    steps: [
      { t: 0, send: 'start' },
      { t: 5000, send: 'start' },
      { t: 6000, send: 'resetStart' },
      { t: 22000, send: 'split', index: 1 },
      { t: 30000, send: 'finish', displayMs: 30000 },
      { t: 31000, send: 'resetFinish' },
      { t: 47000, send: 'finish', displayMs: 47000 },
      { t: 60000, send: 'start' },
      { t: 82000, send: 'split', index: 1 },
      { t: 105000, send: 'finish', displayMs: 45000 },
    ],
    truth: [
      start,
      start,
      { type: 'resetStart' },
      { type: 'split', index: 1, ms: 22000 },
      finish(30000, [22000]),
      { type: 'resetFinish' },
      finish(47000, [22000]),
      start,
      { type: 'split', index: 1, ms: 22000 },
      finish(45000, [22000]),
    ],
  },
  {
    name: 'clock-wraparound',
    device: 'jacircuits-chrono',
    splits: 1,
    clockStart: 980000,
    notes:
      'The 6-digit clock wraps from 999999 to 000000 while car A is on course (between its start and its split), then car B runs after the wrap.',
    steps: [
      { t: 0, send: 'start' },
      { t: 25000, send: 'split', index: 1 },
      { t: 45678, send: 'finish', displayMs: 45678 },
      { t: 50000, send: 'start' },
      { t: 72000, send: 'split', index: 1 },
      { t: 95000, send: 'finish', displayMs: 45000 },
    ],
    truth: [
      start,
      { type: 'split', index: 1, ms: 25000 },
      finish(45678, [25000]),
      start,
      { type: 'split', index: 1, ms: 22000 },
      finish(45000, [22000]),
    ],
  },
  {
    name: 'three-cars-on-course',
    device: 'jacircuits-chrono',
    splits: 1,
    clockStart: 700000,
    notes:
      'Three cars on course at once, 15 s apart, with their splits interleaved. Car B misses a gate (a DNF) but still crosses the finish: the timer times it like any car, and the Time Keeper marks the DNF.',
    steps: [
      { t: 0, send: 'start' },
      { t: 15000, send: 'start' },
      { t: 21000, send: 'split', index: 1 },
      { t: 30000, send: 'start' },
      { t: 37500, send: 'split', index: 1 },
      { t: 46000, send: 'finish', displayMs: 46000 },
      { t: 52000, send: 'split', index: 1 },
      { t: 61500, send: 'finish', displayMs: 46500 },
      { t: 76200, send: 'finish', displayMs: 46200 },
    ],
    truth: [
      start,
      start,
      { type: 'split', index: 1, ms: 21000 },
      start,
      { type: 'split', index: 1, ms: 22500 },
      finish(46000, [21000]),
      { type: 'split', index: 1, ms: 22000 },
      finish(46500, [22500]),
      finish(46200, [22000]),
    ],
  },
  {
    name: 'dnf-leaves-course',
    device: 'jacircuits-chrono',
    splits: 0,
    clockStart: 800000,
    notes:
      'Car A starts, car B starts 20 s later, then A spins and drives off course without crossing the finish (a DNF that never finishes). The timer still has A on course, so B\'s finish is paired with A\'s start (65.5 s instead of 45.5 s), and car C\'s finish with B\'s start (116 s instead of 46 s). Until someone takes A off course, every later time is wrong; the truth shows what the timer reports with no operator action.',
    steps: [
      { t: 0, send: 'start' },
      { t: 20000, send: 'start' },
      { t: 65500, send: 'finish', displayMs: 65500 },
      { t: 90000, send: 'start' },
      { t: 136000, send: 'finish', displayMs: 116000 },
    ],
    truth: [start, start, finish(65500), start, finish(116000)],
  },
  {
    name: 'disconnect-and-replug',
    device: 'jacircuits-chrono',
    splits: 0,
    clockStart: 400000,
    notes:
      'Car A runs. Car B starts, then the timer cable is unplugged (byte 248) and plugged back in. The server has forgotten B, so B finishing is a finish without a start. Car C then runs normally.',
    steps: [
      { t: 0, send: 'start' },
      { t: 45000, send: 'finish', displayMs: 45000 },
      { t: 60000, send: 'start' },
      { t: 70000, send: 'disconnect' },
      { t: 105000, send: 'finish', displayMs: 45000 },
      { t: 120000, send: 'start' },
      { t: 166000, send: 'finish', displayMs: 46000 },
    ],
    truth: [
      start,
      finish(45000),
      start,
      { type: 'disconnected' },
      warning('finish_without_start'),
      start,
      finish(46000),
    ],
  },
  {
    name: 'noise-and-malformed',
    device: 'jacircuits-chrono',
    splits: 0,
    clockStart: 600000,
    notes:
      'Noise when the port opens, a start frame that arrives in three reads, a frame one digit short, a split frame when the event has no splits, an unknown flag, and a start whose stamp is not all digits. Only the two good runs count.',
    steps: [
      { t: 0, bytes: [0, 127, 13, 10] },
      { t: 1000, send: 'start', cut: [2, 5] },
      { t: 46000, send: 'finish', displayMs: 45000 },
      { t: 60000, bytes: [...ascii('A12345'), 13, 10] },
      { t: 61000, send: 'split', index: 1 },
      { t: 62000, bytes: [...ascii('X123456'), 13, 10] },
      { t: 63000, bytes: [...ascii('A12x456'), 13, 10] },
      { t: 70000, send: 'start' },
      { t: 115500, send: 'finish', displayMs: 45500 },
    ],
    truth: [
      warning('malformed_frame'),
      start,
      finish(45000),
      warning('malformed_frame'),
      warning('split_not_configured'),
      warning('unknown_frame'),
      warning('malformed_frame'),
      start,
      finish(45500),
    ],
  },

  // ---------------------------------------------------------------- JaCircuits Normal
  {
    name: 'times-and-resets',
    device: 'jacircuits-normal',
    splits: 0,
    clockStart: 0,
    notes:
      'The device sends only finished times. After the third time the operator presses reset finish. The cable is unplugged in the middle of a frame (the partial frame is lost), and a short frame arrives once. Ten times count in total.',
    steps: [
      ...TEN_RUNS_MS.slice(0, 3).map((ms, i) => ({ t: 46000 + i * 60000, send: 'time', ms })),
      { t: 170000, send: 'resetFinish' },
      { t: 175000, send: 'time', ms: 47001 },
      { t: 200000, bytes: [128, 51, 50, 248] },
      { t: 210000, bytes: [128, 49, 50, 13, 10] },
      ...TEN_RUNS_MS.slice(3).map((ms, i) => ({ t: 226000 + i * 60000, send: 'time', ms })),
    ].map((step) => /** @type {Step} */ (step)),
    truth: [
      ...TEN_RUNS_MS.slice(0, 3).map((ms) => finish(ms)),
      { type: 'resetFinish' },
      finish(47001),
      { type: 'disconnected' },
      warning('malformed_frame'),
      ...TEN_RUNS_MS.slice(3).map((ms) => finish(ms)),
    ],
  },

  // ---------------------------------------------------------------- TLink Direct
  {
    name: 'ten-runs-and-battery',
    device: 'tlink-direct',
    splits: 0,
    clockStart: 123456789,
    notes:
      'Ten cars, one at a time. Battery levels arrive at the start, again unchanged (not reported), and later with sensor C one step lower. An RF integrity frame is ignored.',
    steps: /** @type {Step[]} */ ([
      { t: 0, send: 'battery', levels: '99890009' },
      { t: 30000, send: 'battery', levels: '99890009' },
      { t: 31000, send: 'integrity', levels: '9:880009' },
      ...tenRuns(),
      { t: 300000, send: 'battery', levels: '99790009' },
    ]).sort((a, b) => a.t - b.t),
    truth: [
      { type: 'battery', levels: { A: 9, B: 9, C: 8, D: 9, E: 0, F: 0, G: 0, Z: 9 } },
      ...tenRunsTruth().slice(0, 10),
      { type: 'battery', levels: { A: 9, B: 9, C: 7, D: 9, E: 0, F: 0, G: 0, Z: 9 } },
      ...tenRunsTruth().slice(10),
    ],
  },
  {
    name: 'errors-and-duplicates',
    device: 'tlink-direct',
    splits: 0,
    clockStart: 200000000,
    notes:
      'Car A starts, then sensor A reports error E3 and the start is sent again (ignored). Car B starts and the start is sent twice (duplicate ignored). Car C starts and the finish sensor (B) reports error E2 while C is on course: C stays on course and finishes normally. Then a start of all zeros (power cycle) and an error from sensor C.',
    steps: [
      { t: 0, send: 'start' },
      { t: 1000, send: 'error', sensor: 'A', code: 3 },
      { t: 1100, send: 'start', stamp: '200000000' },
      { t: 45000, send: 'finish' },
      { t: 60000, send: 'start' },
      { t: 60050, send: 'start', stamp: '200060000' },
      { t: 105500, send: 'finish' },
      { t: 120000, send: 'start' },
      { t: 130000, send: 'error', sensor: 'B', code: 2 },
      { t: 166000, send: 'finish' },
      { t: 170000, send: 'start', stamp: '000000000' },
      { t: 175000, send: 'error', sensor: 'C', code: 1 },
    ],
    truth: [
      start,
      warning('device_error', { sensor: 'A', deviceCode: 3 }),
      warning('start_ignored_after_error'),
      finish(45000),
      start,
      warning('duplicate_start'),
      finish(45500),
      start,
      warning('device_error', { sensor: 'B', deviceCode: 2 }),
      finish(46000),
      warning('invalid_start'),
      warning('device_error', { sensor: 'C', deviceCode: 1 }),
    ],
  },
  {
    name: 'three-cars-on-course',
    device: 'tlink-direct',
    splits: 0,
    clockStart: 300000000,
    notes:
      'Three cars on course at once, 15 s apart, finishing in order. Car B is a DNF (missed a gate) that still crosses the finish.',
    steps: [
      { t: 0, send: 'start' },
      { t: 15000, send: 'start' },
      { t: 30000, send: 'start' },
      { t: 46000, send: 'finish' },
      { t: 61500, send: 'finish' },
      { t: 76200, send: 'finish' },
    ],
    truth: [start, start, start, finish(46000), finish(46500), finish(46200)],
  },
  {
    name: 'clock-wraparound',
    device: 'tlink-direct',
    splits: 0,
    clockStart: 999990000,
    notes: 'The 9-digit clock wraps from 999999999 to 000000000 while the car is on course.',
    steps: [
      { t: 0, send: 'start' },
      { t: 45000, send: 'finish' },
    ],
    truth: [start, finish(45000)],
  },
];
