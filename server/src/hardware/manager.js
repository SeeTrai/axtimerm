// SPDX-License-Identifier: GPL-3.0-only

// Hardware manager (phase 5, P5.4): the I/O around the pure layers. It opens the configured port
// (or a replay), feeds the bytes through framing → parser → timer, sends the timing events to the
// timing service for the live event, records the raw bytes, and reconnects with backoff when the
// timer is unplugged. Status (state, last error, battery, a log of recent messages) goes out
// through `onStatus` for the Hardware page (P5.5).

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

/**
 * @typedef {object} HardwareSettings
 * @property {boolean} enabled
 * @property {string} port serial port path, e.g. COM3 or /dev/ttyUSB0
 * @property {Device | ''} interface
 * @property {boolean} recordRaw keep rotating raw recordings in the data folder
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
 */

export const SETTINGS_KEY = 'hardware';
/** @type {HardwareSettings} */
export const DEFAULT_SETTINGS = { enabled: false, port: '', interface: '', recordRaw: true };
export const LOG_SIZE = 50;
/** Reconnect waits, in ms; the last one repeats. */
export const BACKOFF_MS = [1000, 2000, 5000, 10000, 30000];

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
  let attempt = 0;
  /** @type {any} */
  let retryHandle = null;
  let framer = emptyFramer();
  /** @type {import('./timer.js').TimerState | null} */
  let timer = null;
  /** @type {{ write: (bytes: Uint8Array) => void } | null} */
  let recorder = null;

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
    framer = emptyFramer();
    timer = createTimer({ device, splitCount: getLiveEvent()?.numberOfSplits ?? 0 });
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
    for (const message of decoded.messages) {
      if (!timer) return;
      const result = applyMessage(timer, message);
      timer = result.state;
      for (const event of result.events) route(event);
    }
    changed();
  }

  /** @param {number} ms */
  const seconds = (ms) => (ms / 1000).toFixed(3);

  /**
   * Sends one timing event to the timing service for the live event.
   * @param {TimingEvent} event
   */
  function route(event) {
    if (event.type === 'battery') {
      battery = event.levels;
      note('info', 'Battery levels updated.');
      return;
    }
    if (event.type === 'warning') return note('warn', event.message);
    if (event.type === 'split') return note('info', `Split ${event.index}: ${seconds(event.ms)}`);

    const live = getLiveEvent();
    if (!live) {
      note('warn', `No live event: ${describe(event)} was not recorded.`);
      return;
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
            return;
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
      if (result && !result.ok) note('warn', `${describe(event)}: ${result.message}`);
      else note(event.type === 'disconnected' ? 'warn' : 'info', describe(event));
    } catch (err) {
      note('error', `${describe(event)} failed: ${/** @type {Error} */ (err).message}`);
    }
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
      connect();
    }, wait);
  }

  async function connect() {
    const { port: path, interface: device } = current;
    if (!current.enabled) return setState('disabled');
    if (!path || !DEVICES.includes(/** @type {Device} */ (device))) {
      return setState('error', 'Choose a port and an interface first.');
    }
    await closePort();
    const mine = generation;
    setState(attempt === 0 ? 'connecting' : 'reconnecting', error);
    /** @type {PortLike} */
    let opened;
    try {
      opened = await openPort(path);
    } catch (err) {
      if (mine !== generation) return;
      const help = openErrorHelp(path, err);
      note('error', help);
      setState('reconnecting', help);
      return scheduleRetry();
    }
    if (mine !== generation) {
      // Stopped while the port was opening.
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
      cancelRetry();
      replaying = null;
      current = readSettings();
      attempt = 0;
      await connect();
    },

    /** Closes the port (or replay) and stops reconnecting. */
    async stop() {
      cancelRetry();
      await closePort();
      recorder = null;
      replaying = null;
      setState(current.enabled ? 'stopped' : 'disabled');
    },

    async restart() {
      await this.stop();
      await this.start();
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
      timer = createTimer({
        device: /** @type {Device} */ (
          DEVICES.includes(/** @type {Device} */ (current.interface))
            ? current.interface
            : 'jacircuits-chrono'
        ),
        splitCount: getLiveEvent()?.numberOfSplits ?? 0,
      });
    }
    const result = applyMessage(timer, message);
    timer = result.state;
    for (const event of result.events) route(event);
    changed();
  }
}
