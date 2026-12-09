// SPDX-License-Identifier: AGPL-3.0-only

// JaCircuits Chrono: the timer sends starts, splits and finishes as clock stamps, and the server
// pairs them (rm-findings §4).

import { readJaFrame, TIME_FLAG, timeMessage } from './jacircuits.js';

/** @typedef {import('./messages.js').DeviceMessage} DeviceMessage */

const FLAGS = { A: 65, B: 66, C: 67, D: 68, S: 83 };

/**
 * @param {number[]} bytes one frame, LF included
 * @returns {DeviceMessage}
 */
export function parseJaChrono(bytes) {
  const frame = readJaFrame(bytes);
  if ('kind' in frame) return frame;
  const { flag, digits } = frame;
  switch (flag) {
    case FLAGS.A:
      return { kind: 'start', stamp: digits };
    case FLAGS.B:
      return { kind: 'finish', stamp: digits };
    case FLAGS.C:
      return { kind: 'split', index: 1, stamp: digits };
    case FLAGS.D:
      return { kind: 'split', index: 2, stamp: digits };
    case FLAGS.S:
      return { kind: 'resetStart' };
    case TIME_FLAG:
      return timeMessage(digits);
    default:
      return { kind: 'unknown', bytes };
  }
}
