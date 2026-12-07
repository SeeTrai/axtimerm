// SPDX-License-Identifier: GPL-3.0-only

// Serial bytes → frames (phase 5, P5.2). Serial reads end anywhere, so the framer keeps the bytes
// of an unfinished frame between chunks. Pure: the caller keeps the returned state.
//
// JaCircuits frames end with LF (byte 10) and the timer sends byte 248 on its own when it is
// disconnected; 248 can cut a frame short, and the partial frame is dropped (rm-findings §4).
// TLink frames end with CR (13). Device formats: server/test/fixtures/hardware/README.md.

/** @typedef {'jacircuits-chrono' | 'jacircuits-normal' | 'tlink-direct'} Device */
/**
 * @typedef {{ kind: 'frame', bytes: number[] }
 *   | { kind: 'disconnected' }
 *   | { kind: 'overflow', bytes: number[] }} Frame
 * `overflow`: more bytes than any frame holds arrived without a terminator (line noise).
 * @typedef {{ pending: number[] }} FramerState
 */

export const DEVICES = /** @type {const} */ ([
  'jacircuits-chrono',
  'jacircuits-normal',
  'tlink-direct',
]);

const LF = 10;
const CR = 13;
const DISCONNECTED = 248;
/** No real frame is this long (JaCircuits 9 bytes, TLink 11); anything longer is noise. */
export const MAX_FRAME = 32;

/** @returns {FramerState} */
export const emptyFramer = () => ({ pending: [] });

/**
 * Split newly received bytes into frames.
 * @param {Device} device
 * @param {FramerState} state
 * @param {ArrayLike<number>} chunk
 * @returns {{ state: FramerState, frames: Frame[] }}
 */
export function splitFrames(device, state, chunk) {
  const jacircuits = device !== 'tlink-direct';
  /** @type {Frame[]} */
  const frames = [];
  let pending = state.pending.slice();
  for (let i = 0; i < chunk.length; i++) {
    const byte = chunk[i];
    if (jacircuits && byte === DISCONNECTED) {
      frames.push({ kind: 'disconnected' });
      pending = [];
      continue;
    }
    // TLink frames end with CR alone. Tolerate an LF after it (a USB adapter or a different
    // firmware could add one) instead of letting it ruin the next frame, as it did in rm.
    if (!jacircuits && byte === LF && pending.length === 0) continue;
    pending.push(byte);
    if (byte === (jacircuits ? LF : CR)) {
      frames.push({ kind: 'frame', bytes: pending });
      pending = [];
    } else if (pending.length > MAX_FRAME) {
      frames.push({ kind: 'overflow', bytes: pending });
      pending = [];
    }
  }
  return { state: { pending }, frames };
}
