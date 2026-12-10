// SPDX-License-Identifier: AGPL-3.0-only

// Serial ports (phase 5, P5.4): list them and open one. `serialport` is the only native module
// (ADR 002), so it is loaded on first use: if its binding fails to load, the app still runs with
// manual timing and the Hardware page shows why.

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * What the manager needs from an open port. A real serial port, a replay and the test fake all
 * have this shape.
 * @typedef {object} PortLike
 * @property {(event: 'data' | 'close' | 'error', listener: (arg?: any) => void) => unknown} on
 * @property {() => Promise<void>} close
 * @property {(bytes: Uint8Array) => Promise<void> | void} [write] bytes to the device (the RA6X80
 *   scoreboard on the timer's line); a replay has none
 *
 * @typedef {{ path: string, manufacturer?: string, serialNumber?: string, vendorId?: string, productId?: string }} PortInfo
 */

export const BAUD = 9600;

/** @type {Promise<{ ok: true, SerialPort: any } | { ok: false, error: string }> | undefined} */
let loading;

/** Loads `serialport` once. */
export function loadSerialport() {
  loading ??= import('serialport').then(
    (mod) => ({ ok: /** @type {const} */ (true), SerialPort: mod.SerialPort }),
    (err) => ({ ok: /** @type {const} */ (false), error: String(err?.message ?? err) }),
  );
  return loading;
}

/**
 * Whether a program is on the PATH.
 * @param {string} name
 */
function onPath(name) {
  return (process.env.PATH ?? '')
    .split(path.delimiter)
    .some((dir) => dir && existsSync(path.join(dir, name)));
}

/**
 * Serial devices under /dev, for Linux systems without udev (containers, minimal images).
 * `serialport` lists Linux ports with `udevadm`, and a missing `udevadm` crashes the process
 * from inside the library instead of rejecting.
 * @returns {PortInfo[]}
 */
function devSerialPorts() {
  try {
    return readdirSync('/dev')
      .filter((name) => /^tty(USB|ACM|AMA|S)\d+$/.test(name))
      .map((name) => ({ path: `/dev/${name}` }));
  } catch {
    return [];
  }
}

/**
 * Lists serial ports.
 * @returns {Promise<{ ok: true, ports: PortInfo[] } | { ok: false, error: string }>}
 */
export async function listPorts() {
  const lib = await loadSerialport();
  if ('error' in lib) return { ok: false, error: lib.error };
  if (process.platform === 'linux' && !onPath('udevadm')) {
    return { ok: true, ports: devSerialPorts() };
  }
  try {
    const ports = await lib.SerialPort.list();
    return {
      ok: true,
      ports: ports.map((/** @type {any} */ p) => ({
        path: p.path,
        manufacturer: p.manufacturer,
        serialNumber: p.serialNumber,
        vendorId: p.vendorId,
        productId: p.productId,
      })),
    };
  } catch (err) {
    return { ok: false, error: String(/** @type {Error} */ (err).message ?? err) };
  }
}

/**
 * Explains an error opening a port in words a timing crew can act on.
 * @param {string} portPath
 * @param {unknown} err
 */
export function openErrorHelp(portPath, err) {
  const message = String(/** @type {Error} */ (err)?.message ?? err);
  if (/permission denied|EACCES/i.test(message)) {
    return process.platform === 'linux'
      ? `Permission denied opening ${portPath}. Add this user to the dialout group (sudo usermod -aG dialout $USER), then log out and back in.`
      : `Permission denied opening ${portPath}. Close any other program using it and try again.`;
  }
  if (/busy|EBUSY|access denied/i.test(message)) {
    return `${portPath} is in use by another program. Close it and try again.`;
  }
  if (/no such file|ENOENT|cannot find|not found/i.test(message)) {
    return `${portPath} was not found. Check the cable, then refresh the port list.`;
  }
  return `Could not open ${portPath}: ${message}`;
}

/**
 * Opens a serial port at 9600 8N1.
 * @param {string} portPath
 * @returns {Promise<PortLike>}
 */
export async function openPort(portPath) {
  const lib = await loadSerialport();
  if ('error' in lib) throw new Error(`Serial support did not load: ${lib.error}`);
  const port = new lib.SerialPort({ path: portPath, baudRate: BAUD, autoOpen: false });
  await new Promise((resolve, reject) => {
    port.open((/** @type {Error | null} */ err) => (err ? reject(err) : resolve(undefined)));
  });
  return {
    on: (event, listener) => port.on(event, listener),
    write: (bytes) =>
      new Promise((resolve, reject) => {
        port.write(Buffer.from(bytes), (/** @type {Error | null | undefined} */ err) =>
          err ? reject(err) : resolve(undefined),
        );
      }),
    close: () =>
      new Promise((resolve) => {
        if (!port.isOpen) return resolve();
        port.close(() => resolve());
      }),
  };
}
