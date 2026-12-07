// SPDX-License-Identifier: GPL-3.0-only

// Raw byte recording (phase 5, P5.4): every chunk the timer sends is appended to a `.axtcap` file
// in the data folder, so a problem at an event can be replayed later. Files rotate at a size
// limit and only the newest few are kept (rm's raw log grew forever, rm-findings §2).

import { appendFileSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const RECORDING_PREFIX = 'hw-';

/**
 * A file name from the clock, safe on every OS (no colons).
 * @param {number} ms
 * @param {string} device
 */
export function recordingName(ms, device) {
  const stamp = new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  return `${RECORDING_PREFIX}${stamp}-${device}.axtcap`;
}

/**
 * @param {object} options
 * @param {string} options.dir folder for recordings (created if missing)
 * @param {import('./framing.js').Device} options.device
 * @param {number} [options.splits]
 * @param {string} [options.notes]
 * @param {number} [options.maxBytes] start a new file past this size
 * @param {number} [options.maxFiles] recordings to keep (0 = all)
 * @param {() => number} [options.clock]
 */
export function createRecorder({
  dir,
  device,
  splits = 0,
  notes = '',
  maxBytes = 5 * 1024 * 1024,
  maxFiles = 4,
  clock = Date.now,
}) {
  mkdirSync(dir, { recursive: true });
  /** @type {string} */
  let file;
  let startedAt = 0;
  let size = 0;

  function open() {
    startedAt = clock();
    let name = recordingName(startedAt, device);
    for (let n = 2; existsIn(name); n++) name = name.replace(/(-\d+)?\.axtcap$/, `-${n}.axtcap`);
    file = path.join(dir, name);
    const header = {
      device,
      baud: 9600,
      splits,
      capturedAt: new Date(startedAt).toISOString(),
      notes,
    };
    const line = `${JSON.stringify(header)}\n`;
    writeFileSync(file, line);
    size = Buffer.byteLength(line);
    prune();
  }

  /** @param {string} name */
  function existsIn(name) {
    try {
      statSync(path.join(dir, name));
      return true;
    } catch {
      return false;
    }
  }

  /** Recordings in the folder, oldest first (names sort by time). */
  function recordings() {
    return readdirSync(dir)
      .filter((name) => name.startsWith(RECORDING_PREFIX) && name.endsWith('.axtcap'))
      .sort();
  }

  function prune() {
    if (maxFiles <= 0) return;
    const all = recordings();
    for (const name of all.slice(0, Math.max(0, all.length - maxFiles))) {
      rmSync(path.join(dir, name), { force: true });
    }
  }

  open();
  return {
    /** The file being written. */
    get file() {
      return file;
    },
    /** @param {Uint8Array} bytes */
    write(bytes) {
      if (size >= maxBytes) open();
      const line = `${JSON.stringify({ t: clock() - startedAt, b: Buffer.from(bytes).toString('base64') })}\n`;
      appendFileSync(file, line);
      size += Buffer.byteLength(line);
    },
  };
}
