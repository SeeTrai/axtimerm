// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Folders Windows wouldn't delete yet, tried again once every test in the file is done. */
const leftOver = new Set();
let sweepQueued = false;

/**
 * Make a temporary folder that is deleted when the test ends.
 *
 * `t.after` hooks run in the order they were added, so a database a test opens in the folder
 * and closes in a later hook is still open when this one runs. Windows can't delete an open
 * file (EPERM/EBUSY): such a folder is deleted once the test file has finished instead.
 * @param {import('node:test').TestContext} t
 * @returns {string}
 */
export function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'axtime-test-'));
  t.after(() => removeWhenFree(dir));
  return dir;
}

/**
 * Deletes a temp folder now, or, when Windows still holds a file in it (EPERM/EBUSY), once the
 * test file has finished.
 * @param {string} dir
 */
export function removeWhenFree(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    const code = /** @type {NodeJS.ErrnoException} */ (err).code ?? '';
    if (!['EPERM', 'EBUSY'].includes(code)) throw err;
    leftOver.add(dir);
    if (!sweepQueued) {
      sweepQueued = true;
      process.once('beforeExit', sweep);
    }
  }
}

function sweep() {
  for (const dir of leftOver) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // Still held (a helper process on its way out): the OS cleans its temp folder.
    }
  }
  leftOver.clear();
}
