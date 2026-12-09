// SPDX-License-Identifier: AGPL-3.0-only
import { closeSync, mkdirSync, openSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';

const LEVEL_ORDER = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * @typedef {object} Logger
 * @property {(msg: string, data?: object) => void} debug
 * @property {(msg: string, data?: object) => void} info
 * @property {(msg: string, data?: object) => void} warn
 * @property {(msg: string, data?: object) => void} error
 * @property {() => void} close Closes the log file.
 */

/**
 * Create a leveled logger that writes one line per entry to stdout and, when `file` is given, to a
 * log file that is rotated by size (`axtime.log` → `axtime.log.1` … `.N`).
 *
 * Writes are synchronous: logging is light and this keeps lines in order and on disk when the
 * process is killed, which matters more at an event than throughput.
 *
 * @param {object} [options]
 * @param {'debug'|'info'|'warn'|'error'} [options.level]
 * @param {string} [options.file] Path of the log file; omit to log to stdout only.
 * @param {number} [options.maxBytes] Rotate when the file would grow past this size.
 * @param {number} [options.keep] How many rotated files to keep.
 * @param {{ write: (line: string) => unknown } | null} [options.stdout] Null disables console output.
 * @param {{ write: (line: string) => unknown } | null} [options.stderr] Where to report that the
 *   log file failed (disk full, rotation error). Defaults to process.stderr.
 * @param {() => number} [options.clock] Returns epoch ms.
 * @returns {Logger}
 */
export function createLogger({
  level = 'info',
  file,
  maxBytes = 5 * 1024 * 1024,
  keep = 3,
  stdout = process.stdout,
  stderr = process.stderr,
  clock = Date.now,
} = {}) {
  const threshold = LEVEL_ORDER[level] ?? LEVEL_ORDER.info;
  let fd = -1;
  let size = 0;

  if (file) {
    mkdirSync(path.dirname(file), { recursive: true });
    fd = openSync(file, 'a');
    size = statSync(file).size;
  }

  function rotate() {
    closeSync(fd);
    rmSync(`${file}.${keep}`, { force: true });
    for (let i = keep - 1; i >= 1; i--) {
      try {
        renameSync(`${file}.${i}`, `${file}.${i + 1}`);
      } catch {
        // That generation doesn't exist yet.
      }
    }
    renameSync(file, `${file}.1`);
    fd = openSync(file, 'a');
    size = 0;
  }

  /** Stop writing to the file after a failure and say so once on stderr. @param {unknown} err */
  function disableFile(err) {
    try {
      if (fd !== -1) closeSync(fd);
    } catch {
      // Already closed by a failed rotation.
    }
    fd = -1;
    const reason = err instanceof Error ? err.message : String(err);
    stderr?.write(`Log file ${file} disabled after an error: ${reason}\n`);
  }

  /**
   * @param {'debug'|'info'|'warn'|'error'} lvl
   * @param {string} msg
   * @param {object} [data]
   */
  function write(lvl, msg, data) {
    if (LEVEL_ORDER[lvl] < threshold) return;
    const time = new Date(clock()).toISOString();
    const extra = data === undefined ? '' : ` ${safeJson(data)}`;
    const line = `${time} ${lvl.toUpperCase().padEnd(5)} ${msg}${extra}\n`;
    stdout?.write(line);
    if (fd !== -1) {
      // Logging must never take the server down: this can run from response callbacks outside
      // Express's error handling, so a full disk or failed rotation would otherwise crash it.
      try {
        const bytes = Buffer.byteLength(line);
        if (size > 0 && size + bytes > maxBytes) rotate();
        writeSync(fd, line);
        size += bytes;
      } catch (err) {
        disableFile(err);
      }
    }
  }

  return {
    debug: (msg, data) => write('debug', msg, data),
    info: (msg, data) => write('info', msg, data),
    warn: (msg, data) => write('warn', msg, data),
    error: (msg, data) => write('error', msg, data),
    close() {
      if (fd !== -1) closeSync(fd);
      fd = -1;
    },
  };
}

/** @param {object} data */
function safeJson(data) {
  try {
    return JSON.stringify(data, (_key, value) =>
      value instanceof Error
        ? { name: value.name, message: value.message, stack: value.stack }
        : value,
    );
  } catch {
    return '[unserializable]';
  }
}
