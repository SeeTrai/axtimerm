// SPDX-License-Identifier: AGPL-3.0-only

// Frames → device messages for each interface (phase 5, P5.2).

import { splitFrames } from '../framing.js';
import { parseJaChrono } from './jacircuitsChrono.js';
import { parseJaNormal } from './jacircuitsNormal.js';
import { parseTlink } from './tlinkDirect.js';

/** @typedef {import('./messages.js').DeviceMessage} DeviceMessage */
/** @typedef {import('../framing.js').Device} Device */
/** @typedef {import('../framing.js').Frame} Frame */

const PARSERS = {
  'jacircuits-chrono': parseJaChrono,
  'jacircuits-normal': parseJaNormal,
  'tlink-direct': parseTlink,
};

/**
 * @param {Device} device
 * @param {Frame} frame
 * @returns {DeviceMessage}
 */
export function parseFrame(device, frame) {
  if (frame.kind === 'disconnected') return { kind: 'disconnected' };
  if (frame.kind === 'overflow') return { kind: 'malformed', bytes: frame.bytes };
  return PARSERS[device](frame.bytes);
}

/**
 * Framing and parsing in one step: newly received bytes → device messages.
 * @param {Device} device
 * @param {import('../framing.js').FramerState} state
 * @param {ArrayLike<number>} chunk
 * @returns {{ state: import('../framing.js').FramerState, messages: DeviceMessage[] }}
 */
export function decodeChunk(device, state, chunk) {
  const split = splitFrames(device, state, chunk);
  return { state: split.state, messages: split.frames.map((frame) => parseFrame(device, frame)) };
}
