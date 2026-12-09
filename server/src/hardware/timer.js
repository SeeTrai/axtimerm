// SPDX-License-Identifier: AGPL-3.0-only

// Device messages → timing events (phase 5, P5.3). A pure state machine:
// applyMessage(state, message) → { state, events }. It owns the cars on course as seen by the
// timer (a FIFO of start stamps), split pairing, clock wraparound, the TLink duplicate and
// after-error start rules, and battery levels. The manager (P5.4) passes the events on to the
// timing service. Behaviour follows rm 2.3.7's lib/hardwareEvents.js except where rm-findings §2
// says otherwise; the expected results live next to each fixture in
// server/test/fixtures/hardware/*.truth.json.

/** @typedef {import('./framing.js').Device} Device */
/** @typedef {import('./parsers/messages.js').DeviceMessage} DeviceMessage */

/**
 * @typedef {object} TimerState
 * @property {Device} device
 * @property {number} splitCount split timers configured for the live event (0–2)
 * @property {string[]} starts start stamps of the cars on course, oldest first
 * @property {(number | null)[][]} splits per split timer, the split times of the cars on course
 *   by position (null: the car missed it)
 * @property {{ start: string, splits: (number | null)[] }[]} finished the last finished cars,
 *   newest last, so reset finish can put one back on course
 * @property {string | null} lastStartStamp TLink: the last start stamp seen
 * @property {boolean} ignoreNextStart TLink: a sensor A error means the next start is a resend
 * @property {Record<string, number> | null} battery TLink battery levels last reported
 *
 * @typedef {{ type: 'start', stamp: string }
 *   | { type: 'finish', rawMs: number, splits: (number | null)[], start?: string, stamp?: string }
 *   | { type: 'split', index: number, ms: number }
 *   | { type: 'resetStart' }
 *   | { type: 'resetFinish' }
 *   | { type: 'disconnected' }
 *   | { type: 'cleared' }
 *   | { type: 'battery', levels: Record<string, number> }
 *   | { type: 'warning', code: string, message: string, sensor?: string, deviceCode?: number }
 * } TimingEvent
 */

/** How many finished cars reset finish can bring back, newest first. */
export const RESET_DEPTH = 10;

/** TLink error codes, from the RA documentation quoted in rm. */
export const TLINK_ERRORS = {
  1: 'Bad trigger data from sensor B–G',
  2: 'More than 10 s since good data from sensor B–G',
  3: 'Nothing received from sensor A during the last request',
  4: 'More than 10 s since good data from sensor A',
  5: 'Math overflow in a calculation for sensor B–G',
};

const WARNINGS = {
  malformed_frame: 'The timer sent data that could not be read.',
  unknown_frame: 'The timer sent a message this interface does not use.',
  finish_without_start: 'The finish was tripped with no car on course.',
  split_without_car: 'A split was tripped with no car left to reach it.',
  // rm's wording, which timing crews know.
  split_not_configured:
    "Configuration issue. Most likely the event's Number of Splits is not the same as the number of split timers you are using.",
  start_ignored_after_error: 'Ignored a start sent again after a timer error.',
  duplicate_start: 'Ignored a duplicate start.',
  invalid_start: 'The timer sent a start of all zeros (was it power cycled?).',
};

/**
 * @param {{ device: Device, splitCount?: number }} options
 * @returns {TimerState}
 */
export function createTimer({ device, splitCount = 0 }) {
  return {
    device,
    splitCount,
    starts: [],
    splits: Array.from({ length: splitCount }, () => []),
    finished: [],
    lastStartStamp: null,
    ignoreNextStart: false,
    battery: null,
  };
}

/**
 * Elapsed ms between two stamps of a clock that counts ms on `stamp.length` digits and wraps to
 * zero. rm wrapped TLink at 10^(digits of the start without leading zeros); the field width is
 * the real clock size (rm-findings §2).
 * @param {string} start
 * @param {string} stamp
 */
export function elapsedMs(start, stamp) {
  const s = Number(start);
  const f = Number(stamp);
  return f > s ? f - s : f + 10 ** start.length - s;
}

/**
 * @param {keyof typeof WARNINGS | 'device_error'} code
 * @param {{ message?: string, sensor?: string, deviceCode?: number }} [extra]
 * @returns {TimingEvent}
 */
function warning(code, extra = {}) {
  return { type: 'warning', code, message: WARNINGS[code] ?? '', ...extra };
}

/**
 * Feed one device message (or an operator action: `resetStart`, `resetFinish`, `clear`, or
 * `removeStart` when the Time Keeper takes a car that left the course off the list).
 * @param {TimerState} state
 * @param {DeviceMessage | { kind: 'clear' } | { kind: 'removeStart', index: number }} message
 * @returns {{ state: TimerState, events: TimingEvent[] }}
 */
export function applyMessage(state, message) {
  const tlink = state.device === 'tlink-direct';
  switch (message.kind) {
    case 'start': {
      if (tlink && state.ignoreNextStart) {
        return {
          state: { ...state, ignoreNextStart: false },
          events: [warning('start_ignored_after_error')],
        };
      }
      if (tlink && message.stamp === state.lastStartStamp) {
        return { state, events: [warning('duplicate_start')] };
      }
      return {
        state: {
          ...state,
          starts: [...state.starts, message.stamp],
          lastStartStamp: message.stamp,
        },
        events: [{ type: 'start', stamp: message.stamp }],
      };
    }

    case 'finish': {
      const [start, ...onCourse] = state.starts;
      if (start === undefined) return { state, events: [warning('finish_without_start')] };
      const carSplits = state.splits.map((bucket) => bucket[0] ?? null);
      const finished = [...state.finished, { start, splits: carSplits }].slice(-RESET_DEPTH);
      return {
        state: {
          ...state,
          starts: onCourse,
          splits: state.splits.map((bucket) => bucket.slice(1)),
          finished,
        },
        events: [
          {
            type: 'finish',
            rawMs: elapsedMs(start, message.stamp),
            splits: carSplits,
            start,
            stamp: message.stamp,
          },
        ],
      };
    }

    case 'split': {
      const bucket = state.splits[message.index - 1];
      if (!bucket) return { state, events: [warning('split_not_configured')] };
      // Splits pair with cars by position: the first car without this split is the one at the
      // bucket's length in the start FIFO.
      const start = state.starts[bucket.length];
      if (start === undefined) return { state, events: [warning('split_without_car')] };
      const ms = elapsedMs(start, message.stamp);
      const splits = state.splits.map((b, i) => (i === message.index - 1 ? [...b, ms] : b));
      return { state: { ...state, splits }, events: [{ type: 'split', index: message.index, ms }] };
    }

    case 'time':
      // JaCircuits Normal: the device timed the car itself. Chrono sends the same frame for its
      // display after a finish the server has already timed, so it is ignored there (as in rm).
      if (state.device !== 'jacircuits-normal') return { state, events: [] };
      return { state, events: [{ type: 'finish', rawMs: message.ms, splits: [] }] };

    case 'resetStart': {
      // Reported even with no car on course, as rm did: the timing service decides what it means.
      const starts = state.starts.slice(0, -1);
      return {
        state: {
          ...state,
          starts,
          // A split the cancelled car already reached goes with it, or the next car's split would
          // be refused and its finish would carry the cancelled car's time.
          splits: state.splits.map((bucket) => bucket.slice(0, starts.length)),
        },
        events: [{ type: 'resetStart' }],
      };
    }

    case 'resetFinish': {
      const last = state.finished.at(-1);
      if (!last) return { state, events: [{ type: 'resetFinish' }] };
      return {
        state: {
          ...state,
          starts: [last.start, ...state.starts],
          // The car's split times go back in front. A split it had not reached stays to come, unless
          // a car behind it has passed that split since: then a null keeps later splits paired
          // with the right car.
          splits: state.splits.map((bucket, i) => {
            const ms = last.splits[i] ?? null;
            return ms === null && bucket.length === 0 ? [] : [ms, ...bucket];
          }),
          finished: state.finished.slice(0, -1),
        },
        events: [{ type: 'resetFinish' }],
      };
    }

    case 'removeStart': {
      // The timing service already took the car off course, so there is nothing to send on. The
      // splits it reached go with it; a split it never reached was never recorded for it.
      if (state.starts[message.index] === undefined) return { state, events: [] };
      const drop = (/** @type {readonly any[]} */ list) =>
        list.filter((_, i) => i !== message.index);
      return {
        state: { ...state, starts: drop(state.starts), splits: state.splits.map(drop) },
        events: [],
      };
    }

    case 'disconnected':
      return { state: clearCourse(state), events: [{ type: 'disconnected' }] };

    case 'clear':
      return { state: clearCourse(state), events: [{ type: 'cleared' }] };

    case 'error': {
      const event = warning('device_error', {
        sensor: message.sensor,
        deviceCode: message.code,
        message: `Sensor ${message.sensor} error E${message.code}: ${TLINK_ERRORS[message.code] ?? 'unknown error'}.`,
      });
      // After a start sensor error the TLink sends its last start again (rm-findings §4).
      const ignoreNextStart = message.sensor === 'A' ? true : state.ignoreNextStart;
      return { state: { ...state, ignoreNextStart }, events: [event] };
    }

    case 'invalidStart':
      return { state, events: [warning('invalid_start')] };

    case 'battery': {
      const same =
        state.battery &&
        Object.keys(message.levels).every((k) => state.battery[k] === message.levels[k]);
      if (same) return { state, events: [] };
      return {
        state: { ...state, battery: message.levels },
        events: [{ type: 'battery', levels: message.levels }],
      };
    }

    case 'integrity':
      return { state, events: [] };

    case 'malformed':
      return { state, events: [warning('malformed_frame')] };

    case 'unknown':
      return { state, events: [warning('unknown_frame')] };

    default:
      return { state, events: [] };
  }
}

/**
 * Forget every car on course (unplugged timer or operator reset). Battery levels and the TLink
 * duplicate-start memory stay.
 * @param {TimerState} state
 * @returns {TimerState}
 */
function clearCourse(state) {
  return {
    ...createTimer({ device: state.device, splitCount: state.splitCount }),
    // rm kept these across a reset too: a resent start after reconnecting is still a duplicate.
    lastStartStamp: state.lastStartStamp,
    ignoreNextStart: state.ignoreNextStart,
    battery: state.battery,
  };
}
