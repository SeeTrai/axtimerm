// SPDX-License-Identifier: AGPL-3.0-only

// Starts the USB writer (writer.js) as a helper process: the same program, run with the hidden
// `usb-writer` command. From a source checkout that is `node server/src/cli.js usb-writer`; in the
// single executable it is the executable itself.

import { spawn } from 'node:child_process';
import { isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';
import { WRITER_COMMAND } from './writer.js';

const CLI = fileURLToPath(new URL('../cli.js', import.meta.url));

/**
 * What the USB backup service needs from a running writer (a test can pass its own).
 * @typedef {object} WriterHandle
 * @property {(message: { type: string, [key: string]: unknown }) => void} postMessage
 * @property {(event: string, listener: (...args: any[]) => void) => WriterHandle} on
 * @property {(event: string, listener: (...args: any[]) => void) => WriterHandle} once
 * @property {() => Promise<void>} terminate
 */

/**
 * @param {import('./writer.js').WriterOptions} options
 * @returns {WriterHandle}
 */
export function startWriterProcess(options) {
  const child = spawn(process.execPath, isSea() ? [WRITER_COMMAND] : [CLI, WRITER_COMMAND], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    serialization: 'advanced',
    windowsHide: true,
  });
  /** @type {WriterHandle} */
  const handle = {
    postMessage(message) {
      // A helper that just exited: its exit event tells the service.
      if (child.connected) child.send(message, () => {});
    },
    on(event, listener) {
      child.on(event, listener);
      return handle;
    },
    once(event, listener) {
      child.once(event, listener);
      return handle;
    },
    async terminate() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    },
  };
  handle.postMessage({ type: 'start', options });
  return handle;
}
