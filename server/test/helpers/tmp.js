// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Make a temporary folder that is deleted when the test ends.
 * @param {import('node:test').TestContext} t
 * @returns {string}
 */
export function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'axtime-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
