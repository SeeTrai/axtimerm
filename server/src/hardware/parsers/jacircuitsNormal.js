// SPDX-License-Identifier: AGPL-3.0-only

// JaCircuits Normal: the timer works out each finished time itself and sends only that
// (rm-findings §4).

import { readJaFrame, TIME_FLAG, timeMessage } from './jacircuits.js';

/** @typedef {import('./messages.js').DeviceMessage} DeviceMessage */

/**
 * @param {number[]} bytes one frame, LF included
 * @returns {DeviceMessage}
 */
export function parseJaNormal(bytes) {
  const frame = readJaFrame(bytes);
  if ('kind' in frame) return frame;
  return frame.flag === TIME_FLAG ? timeMessage(frame.digits) : { kind: 'unknown', bytes };
}
