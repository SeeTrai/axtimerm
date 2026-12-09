// SPDX-License-Identifier: AGPL-3.0-only

// Capture files (`.axtcap`, phase 5): JSON Lines. The first line is a header
// ({ device, baud, splits, capturedAt, notes, derived? }); each further line is one serial read,
// { t: ms since the capture started, b: base64 bytes }. Pure: callers read and write the file.

import { DEVICES } from './framing.js';

/**
 * @typedef {object} CaptureHeader
 * @property {import('./framing.js').Device} device
 * @property {number} baud
 * @property {number} splits
 * @property {string | null} capturedAt
 * @property {string} [notes]
 * @property {boolean} [derived] true when built from rm's formats rather than recorded
 *
 * @typedef {{ header: CaptureHeader, chunks: { t: number, bytes: Uint8Array }[] }} Capture
 */

/**
 * @param {string} text
 * @returns {Capture}
 */
export function parseCapture(text) {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  if (lines.length === 0) throw new Error('empty capture file');
  const header = JSON.parse(lines[0]);
  if (!DEVICES.includes(header.device)) throw new Error(`unknown device "${header.device}"`);
  const chunks = lines.slice(1).map((line, i) => {
    const { t, b } = JSON.parse(line);
    if (!Number.isFinite(t) || typeof b !== 'string') {
      throw new Error(`capture line ${i + 2}: expected { t, b }`);
    }
    return { t, bytes: new Uint8Array(Buffer.from(b, 'base64')) };
  });
  return { header, chunks };
}
