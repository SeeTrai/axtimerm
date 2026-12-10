// SPDX-License-Identifier: AGPL-3.0-only

// Hardware manager (phase 5, P5.4): the I/O around the pure layers. It opens the configured port
// (or a replay), feeds the bytes through framing → parser → timer, sends the timing events to the
// timing service for the live event, records the raw bytes, and reconnects with backoff when the
// timer is unplugged. Status (state, last error, battery, a log of recent messages) goes out
// through `onStatus` for the Hardware page (P5.5).

import { encodeTime as ra6x80Bytes } from './display/ra6x80.js';
import { DEVICES, emptyFramer } from './framing.js';
import { decodeChunk } from './parsers/index.js';
import {
  listPorts as listSerialPorts,
  openErrorHelp,
  openPort as openSerialPort,
} from './ports.js';
import { createReplayPort } from './replay.js';
import { applyMessage, createTimer } from './timer.js';

/** @typedef {import('./framing.js').Device} Device */
/** @typedef {import('./ports.js').PortLike} PortLike */
/** @typedef {import('./timer.js').TimingEvent} TimingEvent */
/** @typedef {import('./parsers/messages.js').DeviceMessage} DeviceMessage */

/**
 * @typedef {object} HardwareSettings
 * @property {boolean} enabled
 * @property {string} port serial port path, e.g. COM3 or /dev/ttyUSB0
 * @property {Device | ''} interface
 * @property {boolean} recordRaw keep rotating raw recordings in the data folder
 * @property {Display} display scoreboard that shows each finish time, written on the timer's
 *   own port as rm did ('' for none)
 *
 * @typedef {'' | 'ra6x80'} Display
 *
 * @typedef {'disabled' | 'stopped' | 'connecting' | 'connected' | 'reconnecting' | 'replaying'
 *   | 'error'} HardwareState
 *
 * @typedef {{ at: number, level: 'info' | 'warn' | 'error', text: string }} LogLine
 *
 * @typedef {object} HardwareStatus
 * @property {HardwareSettings} settings
 * @property {HardwareState} state
 * @property {string | null} error what went wrong, in words a timing crew can act on
 * @property {Record<string, number> | null} battery TLink battery levels
 * @property {number} onCourse cars on course as the timer sees them
 * @property {{ name: string, speed: import('./replay.js').ReplaySpeed } | null} replay
 * @property {LogLine[]} log newest last
 * @property {boolean} garbled the timer keeps sending what this interface can't read (see
 *   GARBLED_AFTER): the wrong interface chosen, a timer set to another speed, or a bad cable
 */

export const SETTINGS_KEY = 'hardware';
/** @type {HardwareSettings} */
export const DEFAULT_SETTINGS = {
  enabled: false,
  port: '',
  interface: '',
  recordRaw: true,
  display: '',
};
/** @type {Display[]} */
export const DISPLAYS = ['', 'ra6x80'];
export const LOG_SIZE = 50;
/** Reconnect waits, in ms; the last one repeats. */
export const BACKOFF_MS = [1000, 2000, 5000, 10000, 30000];
/**
 * Unreadable messages in a row (malformed or unknown frames, or JaCircuits' disconnect byte) after
 * which the Hardware page says the data looks garbled. Read at the wrong speed, or with the wrong
 * interface chosen, a timer's bytes come out as exactly that, and never as a start or finish
 * (P5.8, server/test/hardware/wrongBaud.test.js), so without this hint nothing would say why no
 * times arrive. One unplug sends a single disconnect byte, so it stays under the limit.
 */
export const GARBLED_AFTER = 3;
export const GARBLED_HELP =
  "The timer is sending data that can't be read. Check that the interface chosen here matches the timer, that the timer is set to 9600 baud, and the cable.";
const UNREADABLE = new Set(['malformed', 'unknown', 'disconnected']);

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/timing.js').createTimingService>} deps.timing
 * @param {() => ({ id: number, numberOfSplits: number, name?: string } | null | undefined)} deps.getLiveEvent
 * @param {{ get: (key: string, fallback?: unknown) => unknown }} deps.settings
 * @param {import('../log.js').Logger} [deps.log]
 * @param {(path: string) => Promise<PortLike>} [deps.openPort]
 * @param {typeof listSerialPorts} [deps.listPorts]
 * @param {(opts: { device: Device, splits: number }) => { write: (bytes: Uint8Array) => void }} [deps.createRecorder]
 * @param {() => number} [deps.clock]
 * @param {(fn: () => void, ms: number) => any} [deps.setTimer]
 * @param {(handle: any) => void} [deps.clearTimer]
 * @param {(status: HardwareStatus) => void} [deps.onStatus]
 */
export function createHardwareManager({
  timing,
  getLiveEvent,
  settings,
  log,
  openPort = openSerialPort,
  listPorts = listSerialPorts,
  createRecorder,
  clock = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onStatus = () => {},
}) {
  /** @type {HardwareSettings} */
  let current = readSettings();
  /** @type {HardwareState} */
  let state = 'stopped';
  /** @type {string | null} */
  let error = null;
  /** @type {Record<string, number> | null} */
  let battery = null;
  /** @type {LogLine[]} */
  let lines = [];
  /** @type {HardwareStatus['replay']} */
  let replaying = null;

  /** @type {PortLike | null} */
  let port = null;
  /** Bumped on every connect and stop, so callbacks from an old port are ignored. */
  let generation = 0;
  /**
   * Bumped by every start, stop, replay and reconnect. Each one checks it after every await and
   * gives up if a newer one has begun, so a stop right after a start (or a replay) always wins.
   */
  let lifecycle = 0;
  /** The live event the timer's cars on course belong to. */
  let pipelineEventId = /** @type {number | null} */ (null);
  let attempt = 0;
  /** @type {any} */
  let retryHandle = null;
  let framer = emptyFramer();
  /** @type {import('./timer.js').TimerState | null} */
  let timer = null;
  /** @type {{ write: (bytes: Uint8Array) => void } | null} */
  let recorder = null;
  /** Unreadable messages since the last readable one, and whether that passed GARBLED_AFTER. */
  let unreadable = 0;
  let garbled = false;

  function readSettings() {
    const stored = /** @type {Partial<HardwareSettings>} */ (settings.get(SETTINGS_KEY, {}) ?? {});
    return { ...DEFAULT_SETTINGS, ...stored };
  }

  /** @returns {HardwareStatus} */
  function status() {
    return {
      settings: { ...current },
      state,
      error,
      battery,
      onCourse: timer?.starts.length ?? 0,
      replay: replaying,
      log: lines.slice(),
      // Only while something is connected: a stopped or unplugged timer sends nothing at all.
      garbled: garbled && port !== null,
    };
  }

  const changed = () => onStatus(status());

  /** @param {LogLine['level']} level @param {string} text */
  function note(level, text) {
    lines = [...lines, { at: clock(), level, text }].slice(-LOG_SIZE);
    if (level === 'error') log?.error(`hardware: ${text}`);
    else if (level === 'warn') log?.warn(`hardware: ${text}`);
    else log?.info(`hardware: ${text}`);
  }

  /** @param {HardwareState} next @param {string | null} [err] */
  function setState(next, err = null) {
    state = next;
    error = err;
    changed();
  }

  function cancelRetry() {
    if (retryHandle !== null) clearTimer(retryHandle);
    retryHandle = null;
  }

  async function closePort() {
    const old = port;
    port = null;
    generation++;
    if (old) {
      try {
        await old.close();
      } catch {
        // Already gone (unplugged): nothing to close.
      }
    }
  }

  /** @param {Device} device */
  function resetPipeline(device) {
    // A fresh timer can't finish the cars the old one had on course (a restart, new settings or
    // a replay), so they come off the Time Keeper's on-course list too.
    if (timer && timer.starts.length > 0) {
      followLiveEvent();
      feed({ kind: 'clear' });
    }
    framer = emptyFramer();
    unreadable = 0;
    garbled = false;
    // Battery levels belong to the timer that sent them; JaCircuits never sends any.
    battery = null;
    const live = getLiveEvent();
    timer = createTimer({ device, splitCount: live?.numberOfSplits ?? 0 });
    pipelineEventId = live?.id ?? null;
  }

  /**
   * A start belongs to the event that was live when the car left. If another event has gone live
   * since (or none was), the timer forgets its cars on course, so a finish never pairs with a
   * start from another event. Nothing is sent to the timing service: the new event has its own
   * cars on course.
   */
  function followLiveEvent() {
    const live = getLiveEvent();
    const id = live?.id ?? null;
    if (!timer || id === pipelineEventId) return;
    const hadCars = timer.starts.length > 0;
    const cleared = applyMessage(timer, { kind: 'clear' }).state;
    const splitCount = live?.numberOfSplits ?? 0;
    timer = { ...cleared, splitCount, splits: Array.from({ length: splitCount }, () => []) };
    pipelineEventId = id;
    if (hadCars) note('warn', 'The live event changed: cars on course from before were dropped.');
  }

  // The Time Keeper (or the manual timer) changed the cars on course: a car left the course, a
  // reset start, a reset finish or a cleared course. The timer makes the same change to its own
  // list of starts, or every later finish would be timed from the wrong car's start. Changes the
  // timer sent itself (hardware, replay) already happened here.
  timing.onCourseChange?.((change) => {
    if (change.source === 'hardware' || change.source === 'replay') return;
    if (!timer || change.eventId !== pipelineEventId) return;
    if (change.kind === 'clear') {
      if (timer.starts.length > 0) note('info', 'Cars on course cleared (Time Keeper).');
      timer = applyMessage(timer, { kind: 'clear' }).state;
      changed();
      return;
    }
    if (timer.starts.length !== change.countBefore) {
      // Manual starts mixed in, or the two lists already disagree: guessing could drop the wrong car.
      note(
        'warn',
        `${{ reset_start: 'A start was reset', reset_finish: 'A finish was reset' }[change.kind] ?? 'A car was taken off course'}, but the timer has a different number of cars on course. Use Reset all if the next times look wrong.`,
      );
      return;
    }
    if (change.kind === 'reset_start') {
      timer = applyMessage(timer, { kind: 'resetStart' }).state;
      note('info', 'Newest start reset (Time Keeper).');
    } else if (change.kind === 'reset_finish') {
      // Only the car the timer itself timed: its last finish must be the very start being put
      // back. A car started or finished by hand (the Manual Timer) isn't the timer's to restore,
      // and putting back an older car's start would time the next finish from it.
      const last = timer.finished.at(-1);
      if (!last || !change.startStamp || last.start !== change.startStamp) {
        note(
          'warn',
          'A finish was reset, but the timer did not time that car, so its own cars on course stay as they are. Use Reset all if the next times look wrong.',
        );
        return;
      }
      timer = applyMessage(timer, { kind: 'resetFinish' }).state;
      note('info', 'Last finish reset: that car is back on course (Time Keeper).');
    } else {
      const index = change.index ?? 0;
      timer = applyMessage(timer, { kind: 'removeStart', index }).state;
      note(
        'info',
        `Car ${index + 1} of ${change.countBefore} on course left the course (Time Keeper).`,
      );
    }
    changed();
  });

  /**
   * Feeds one message through the timer and sends its events on. The timer only takes the new
   * state when the timing service accepted every event, so the two never disagree about the cars
   * on course (a refused reset finish, a start with no live event, a failed write).
   * @param {DeviceMessage | { kind: 'resetStart' | 'resetFinish' | 'clear' }} message
   */
  function feed(message) {
    if (!timer) return;
    const result = applyMessage(timer, message);
    let accepted = true;
    for (const event of result.events) accepted = route(event) && accepted;
    // An unplugged timer or a reset-all forgets its cars whatever the timing service said.
    const forgets = message.kind === 'disconnected' || message.kind === 'clear';
    if (accepted || forgets) timer = result.state;
  }

  /**
   * Attaches a port's listeners. `onClose` decides what an unexpected close means.
   * @param {PortLike} p
   * @param {Device} device
   * @param {() => void} onClose
   */
  function attach(p, device, onClose) {
    const mine = generation;
    p.on('data', (/** @type {Uint8Array} */ chunk) => {
      if (mine === generation) receive(device, chunk);
    });
    p.on('error', (/** @type {Error} */ err) => {
      if (mine === generation) note('error', String(err?.message ?? err));
    });
    p.on('close', () => {
      if (mine === generation) onClose();
    });
  }

  /** @param {Device} device @param {Uint8Array} chunk */
  function receive(device, chunk) {
    try {
      recorder?.write(chunk);
    } catch (err) {
      note('warn', `Could not record raw bytes: ${/** @type {Error} */ (err).message}`);
      recorder = null;
    }
    const decoded = decodeChunk(device, framer, chunk);
    framer = decoded.state;
    followLiveEvent();
    for (const message of decoded.messages) {
      checkReadable(message);
      feed(message);
    }
    changed();
  }

  /**
   * Notices a run of unreadable messages (GARBLED_AFTER), once, and clears it on the next good one.
   * @param {DeviceMessage} message
   */
  function checkReadable(message) {
    if (!UNREADABLE.has(message.kind)) {
      if (garbled) note('info', 'The timer data is readable again.');
      unreadable = 0;
      garbled = false;
      return;
    }
    unreadable++;
    if (unreadable >= GARBLED_AFTER && !garbled) {
      garbled = true;
      note('error', GARBLED_HELP);
    }
  }

  /** @param {number} ms */
  const seconds = (ms) => (ms / 1000).toFixed(3);

  /**
   * Sends one timing event to the timing service for the live event.
   * @param {TimingEvent} event
   * @returns {boolean} whether the timing service took it (or it needed nothing from it)
   */
  function route(event) {
    if (event.type === 'finish') showOnScoreboard(event.rawMs);
    if (event.type === 'battery') {
      battery = event.levels;
      note('info', 'Battery levels updated.');
      return true;
    }
    if (event.type === 'warning') {
      note('warn', event.message);
      return true;
    }
    if (event.type === 'split') {
      note('info', `Split ${event.index}: ${seconds(event.ms)}`);
      return true;
    }

    const live = getLiveEvent();
    if (!live) {
      note('warn', `No live event: ${describe(event)} was not recorded.`);
      return false;
    }
    /** @type {import('../db/repos/timerEvents.js').TimerSource} */
    const source = replaying ? 'replay' : 'hardware';
    const who = { actor: null, source };
    try {
      /** @type {{ ok: boolean, message?: string, matchedRunId?: unknown } | undefined} */
      let result;
      switch (event.type) {
        case 'start':
          result = timing.start(live.id, { ...who, stamp: event.stamp });
          break;
        case 'finish': {
          // The run stores split times in order; a missed split ends the list, so later splits
          // can't slide into its place.
          const missed = event.splits.indexOf(null);
          const splits = /** @type {number[]} */ (
            missed === -1 ? event.splits : event.splits.slice(0, missed)
          );
          result = timing.apply(
            live.id,
            'finishNext',
            { rawMs: event.rawMs, splits },
            { ...who, stamp: event.stamp ?? null },
          );
          if (result.ok && result.matchedRunId === null) {
            note(
              'warn',
              `Finish ${seconds(event.rawMs)} with no car in the queue: kept as a raw time.`,
            );
            return true;
          }
          break;
        }
        case 'resetStart':
          result = timing.timerEvent(live.id, 'reset_start', who);
          break;
        case 'resetFinish':
          result = timing.apply(live.id, 'resetFinish', {}, who);
          break;
        case 'disconnected':
        case 'cleared':
          // The timer forgot its cars on course, so the on-course list must too.
          result = timing.timerEvent(live.id, 'clear', who);
          break;
      }
      if (result && !result.ok) {
        note('warn', `${describe(event)}: ${result.message}`);
        return false;
      }
      note(event.type === 'disconnected' ? 'warn' : 'info', describe(event));
      return true;
    } catch (err) {
      note('error', `${describe(event)} failed: ${/** @type {Error} */ (err).message}`);
      return false;
    }
  }

  /**
   * Sends a finish time to the scoreboard, if one is set. Like rm, every finish the timer sends is
   * shown, whether or not a car was queued for it, on the port the timer is on. A replay has no
   * port to write to, and a failed write never stops the timing.
   * @param {number} rawMs
   */
  function showOnScoreboard(rawMs) {
    if (current.display !== 'ra6x80' || replaying || !port?.write) return;
    const mine = generation;
    try {
      Promise.resolve(port.write(ra6x80Bytes(rawMs))).catch((err) => {
        if (mine === generation) scoreboardFailed(err);
      });
    } catch (err) {
      scoreboardFailed(err);
    }
  }

  /** @param {unknown} err */
  function scoreboardFailed(err) {
    note(
      'warn',
      `Could not send the time to the scoreboard: ${/** @type {Error} */ (err)?.message ?? err}`,
    );
    changed();
  }

  /** @param {TimingEvent} event */
  function describe(event) {
    switch (event.type) {
      case 'start':
        return 'Start';
      case 'finish':
        return `Finish ${seconds(event.rawMs)}`;
      case 'resetStart':
        return 'Reset start';
      case 'resetFinish':
        return 'Reset finish';
      case 'disconnected':
        return 'Timer disconnected: cars on course cleared';
      case 'cleared':
        return 'Cars on course cleared';
      default:
        return event.type;
    }
  }

  function scheduleRetry() {
    cancelRetry();
    const wait = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
    attempt++;
    retryHandle = setTimer(() => {
      retryHandle = null;
      connect(++lifecycle);
    }, wait);
  }

  /** Closes whatever is open and stops recording. */
  async function shutDown() {
    // Cleared before the await, so a slow close can't wipe out a replay that started meanwhile.
    recorder = null;
    replaying = null;
    await closePort();
  }

  /** @param {number} ticket this connect's `lifecycle` value */
  async function connect(ticket) {
    const { port: path, interface: device } = current;
    if (!current.enabled || !path || !DEVICES.includes(/** @type {Device} */ (device))) {
      // Turned off or unset while connected: the old port must not keep feeding the event.
      await shutDown();
      if (ticket !== lifecycle) return;
      if (!current.enabled) return setState('disabled');
      return setState('error', 'Choose a port and an interface first.');
    }
    await closePort();
    if (ticket !== lifecycle) return;
    const mine = generation;
    setState(attempt === 0 ? 'connecting' : 'reconnecting', error);
    /** @type {PortLike} */
    let opened;
    try {
      opened = await openPort(path);
    } catch (err) {
      if (mine !== generation || ticket !== lifecycle) return;
      const help = openErrorHelp(path, err);
      note('error', help);
      setState('reconnecting', help);
      return scheduleRetry();
    }
    if (mine !== generation || ticket !== lifecycle) {
      // Stopped, or another start or replay began, while the port was opening.
      await opened.close().catch(() => {});
      return;
    }
    port = opened;
    attempt = 0;
    const typed = /** @type {Device} */ (device);
    resetPipeline(typed);
    if (current.recordRaw && createRecorder) {
      try {
        recorder = createRecorder({ device: typed, splits: timer?.splitCount ?? 0 });
      } catch (err) {
        note('warn', `Raw recording is off: ${/** @type {Error} */ (err).message}`);
        recorder = null;
      }
    }
    attach(opened, typed, () => {
      port = null;
      generation++;
      // The new connection starts a fresh timer, so cars it can no longer finish come off the
      // Time Keeper's on-course list too.
      if (timer && timer.starts.length > 0) {
        followLiveEvent();
        feed({ kind: 'clear' });
      }
      note('warn', `${path} closed (unplugged?). Reconnecting.`);
      setState('reconnecting', `${path} closed. Check the cable.`);
      scheduleRetry();
    });
    note('info', `Connected to ${path} (${typed}).`);
    setState('connected');
  }

  return {
    status,

    /** Lists the serial ports the Hardware page can offer. */
    listPorts: () => listPorts(),

    /** Reads the settings again and connects if hardware is enabled. */
    async start() {
      const ticket = ++lifecycle;
      cancelRetry();
      replaying = null;
      current = readSettings();
      attempt = 0;
      await connect(ticket);
    },

    /** Closes the port (or replay) and stops reconnecting. */
    async stop() {
      const ticket = ++lifecycle;
      cancelRetry();
      await shutDown();
      if (ticket !== lifecycle) return;
      setState(current.enabled ? 'stopped' : 'disabled');
    },

    async restart() {
      await this.stop();
      await this.start();
    },

    /**
     * Drops the timer's cars on course without telling the timing service: after a restore the
     * database they belonged to is gone. Call while stopped; `start()` builds a fresh timer.
     */
    forgetTimer() {
      timer = null;
      framer = emptyFramer();
      pipelineEventId = null;
    },

    /** Operator buttons. TLink has none on the device, so these matter most there. */
    resetStart: () => operator({ kind: 'resetStart' }),
    resetFinish: () => operator({ kind: 'resetFinish' }),
    resetAll: () => operator({ kind: 'clear' }),

    /**
     * Plays a capture into the live event instead of the serial port.
     * @param {import('./capture.js').Capture} capture
     * @param {{ name: string, speed?: import('./replay.js').ReplaySpeed }} options
     * @returns {Promise<void>} resolves when the replay ends or is stopped
     */
    replay(capture, { name, speed = 1 }) {
      // Synchronous up to the start, so nothing can slip in between; a stop or start after this
      // bumps the ticket and closes the replay port.
      ++lifecycle;
      cancelRetry();
      // closePort drops the old port at once (its later events are ignored); the close itself
      // can finish while the replay starts.
      const closing = closePort();
      recorder = null;
      const replayPort = createReplayPort(capture, { speed, setTimer, clearTimer });
      const device = capture.header.device;
      port = replayPort;
      replaying = { name, speed };
      resetPipeline(device);
      attach(replayPort, device, () => {
        port = null;
        replaying = null;
        note('info', `Replay of ${name} finished.`);
        setState(current.enabled ? 'stopped' : 'disabled');
      });
      note('info', `Replaying ${name} (${speed === 'instant' ? 'instant' : `${speed}x`}).`);
      setState('replaying');
      replayPort.start();
      return closing.then(() => replayPort.done);
    },
  };

  /** @param {{ kind: 'resetStart' | 'resetFinish' | 'clear' }} message */
  function operator(message) {
    if (!timer) {
      resetPipeline(
        /** @type {Device} */ (
          DEVICES.includes(/** @type {Device} */ (current.interface))
            ? current.interface
            : 'jacircuits-chrono'
        ),
      );
    }
    followLiveEvent();
    feed(message);
    changed();
  }
}
