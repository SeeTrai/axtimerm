// SPDX-License-Identifier: AGPL-3.0-only

// Replay (phase 5, P5.4): a capture file played back as if it were a serial port, at real speed,
// faster, or all at once. It has the same shape as a real port, so the bytes take exactly the same
// path through framing, parsers, timer and timing service.

/** @typedef {import('./capture.js').Capture} Capture */
/** @typedef {import('./ports.js').PortLike} PortLike */

/** @typedef {1 | 5 | 'instant'} ReplaySpeed */
export const REPLAY_SPEEDS = /** @type {const} */ ([1, 5, 'instant']);

/**
 * @param {Capture} capture
 * @param {object} [options]
 * @param {ReplaySpeed} [options.speed]
 * @param {(fn: () => void, ms: number) => unknown} [options.setTimer]
 * @param {(handle: any) => void} [options.clearTimer]
 * @returns {PortLike & { start: () => void, done: Promise<void> }}
 */
export function createReplayPort(
  capture,
  { speed = 1, setTimer = setTimeout, clearTimer = clearTimeout } = {},
) {
  /** @type {Record<string, ((arg?: any) => void)[]>} */
  const listeners = { data: [], close: [], error: [] };
  const emit = (/** @type {string} */ event, /** @type {any} */ arg = undefined) => {
    for (const fn of listeners[event]) fn(arg);
  };
  /** @type {any} */
  let handle = null;
  let closed = false;
  /** @type {() => void} */
  let finish = () => {};
  const done = new Promise((resolve) => {
    finish = () => resolve(undefined);
  });

  function close() {
    if (closed) return;
    closed = true;
    if (handle !== null) clearTimer(handle);
    handle = null;
    emit('close');
    finish();
  }

  /** @param {number} i */
  function play(i) {
    handle = null;
    if (closed) return;
    if (i >= capture.chunks.length) return close();
    emit('data', Buffer.from(capture.chunks[i].bytes));
    const next = capture.chunks[i + 1];
    const wait =
      next === undefined || speed === 'instant'
        ? 0
        : Math.max(0, next.t - capture.chunks[i].t) / speed;
    handle = setTimer(() => play(i + 1), wait);
  }

  return {
    on(event, listener) {
      listeners[event].push(listener);
    },
    async close() {
      close();
    },
    start() {
      const first = capture.chunks[0];
      const wait = first === undefined || speed === 'instant' ? 0 : first.t / speed;
      handle = setTimer(() => play(0), wait);
    },
    done,
  };
}
