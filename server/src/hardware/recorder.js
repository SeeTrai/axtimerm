// SPDX-License-Identifier: AGPL-3.0-only

// Raw byte recording (phase 5, P5.4): every chunk the timer sends is appended to a `.axtcap` file
// in the data folder, so a problem at an event can be replayed later. Files rotate at a size
// limit and only the newest few are kept (rm's raw log grew forever, rm-findings §2).

import { appendFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
    // Later recordings in the same second get -2, -3, ... after the highest one there, never a
    // freed lower number, so the names keep their order after older files are pruned.
    const base = recordingName(startedAt, device);
    const stem = base.slice(0, -'.axtcap'.length);
    const taken = readdirSync(dir)
      .filter(
        (n) =>
          n === base ||
          (n.startsWith(`${stem}-`) && /^\d+\.axtcap$/.test(n.slice(stem.length + 1))),
      )
      .map((n) => (n === base ? 1 : Number(n.slice(stem.length + 1, -'.axtcap'.length))));
    const name = taken.length === 0 ? base : `${stem}-${Math.max(...taken) + 1}.axtcap`;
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

  /**
   * Recordings in the folder, oldest first: by the time in the name, then by the `-2`, `-3`
   * suffix two recordings in the same second get (a plain name sort puts `-2` first).
   */
  function recordings() {
    /** @param {string} name */
    const order = (name) => {
      const n = /-(\d+)\.axtcap$/.exec(name.slice(RECORDING_PREFIX.length + 15));
      return [
        name.slice(RECORDING_PREFIX.length, RECORDING_PREFIX.length + 15),
        n ? Number(n[1]) : 1,
      ];
    };
    return readdirSync(dir)
      .filter((name) => name.startsWith(RECORDING_PREFIX) && name.endsWith('.axtcap'))
      .map((name) => ({ name, key: order(name) }))
      .sort((a, b) =>
        a.key[0] === b.key[0]
          ? /** @type {number} */ (a.key[1]) - /** @type {number} */ (b.key[1])
          : String(a.key[0]).localeCompare(String(b.key[0])),
      )
      .map((r) => r.name);
  }

  function prune() {
    if (maxFiles <= 0) return;
    // Never the file being written: deleting it would leave appends without a header.
    const all = recordings().filter((name) => path.join(dir, name) !== file);
    for (const name of all.slice(0, Math.max(0, all.length - (maxFiles - 1)))) {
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
